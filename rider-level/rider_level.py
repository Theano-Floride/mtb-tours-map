#!/usr/bin/env python3
"""
Rider level estimator, v1 prototype.

Reads one or more ride files (GPX or FIT) from the same rider, cuts them into
short distance windows, measures gradient and speed in each window, and turns
that into two scores:

  * Climbing (fitness):  vertical speed (VAM, m/h) on climbs steeper than 5 %
  * Descending (skill):  speed on descents, weighted toward steeper gradients

Each score is placed on a 1.0-4.0 scale (1 Beginner, 2 Intermediate,
3 Advanced, 4 Expert). The overall level is the lower of the two, rounded
down, because a group tour is limited by a rider's weakest side.

ALL THRESHOLDS BELOW ARE FIRST GUESSES (marked GUESS) and should be tuned
with real rides from riders whose level the guide already knows.

Usage:
    python rider_level.py ride1.gpx ride2.fit ... [--json] [--ebike]
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

import numpy as np

LEVELS = ["Beginner", "Intermediate", "Advanced", "Expert"]

# ---------------------------------------------------------------- settings
WINDOW_M = 100.0          # GUESS: length of each analysis window in metres
ELEV_SMOOTH_M = 50.0      # GUESS: elevation smoothing distance (GPS/baro noise)
STOP_SPEED_KMH = 2.0      # below this a window counts as stopped and is dropped
MAX_GAP_S = 60.0          # a time gap above this splits the track (pause)

# Lift / shuttle filter: nobody pedals uphill faster than this vertically.
LIFT_VAM_MH = 2000.0      # GUESS
EBIKE_FLAG_VAM_MH = 1300.0  # GUESS: sustained VAM above this hints at an e-bike

# Climbing score anchors: VAM (m/h) on climbs > 5 %  -> score 1..4   (GUESS)
CLIMB_ANCHORS = [(300, 1.0), (550, 2.0), (800, 3.0), (1050, 4.0)]
# e-bike riders climb much faster, so use separate anchors           (GUESS)
CLIMB_ANCHORS_EBIKE = [(600, 1.0), (900, 2.0), (1200, 3.0), (1500, 4.0)]

# Descending: gradient bins (percent, negative) and speed anchors in km/h.
# Steeper bins weigh more because they say more about technique.     (GUESS)
DESCENT_BINS = [
    # (from %, to %, weight, [(km/h, score), ...])
    (-6, -3, 0.5, [(12, 1.0), (18, 2.0), (24, 3.0), (30, 4.0)]),
    (-10, -6, 1.0, [(10, 1.0), (15, 2.0), (21, 3.0), (27, 4.0)]),
    (-15, -10, 1.5, [(8, 1.0), (12, 2.0), (17, 3.0), (23, 4.0)]),
    (-25, -15, 2.0, [(6, 1.0), (9, 2.0), (13, 3.0), (18, 4.0)]),
    (-60, -25, 2.5, [(4, 1.0), (6, 2.0), (9, 3.0), (13, 4.0)]),
]
MIN_WINDOWS_PER_BIN = 5   # ignore a bin with less evidence than this
SPEED_PERCENTILE = 75     # use the rider's 75th-percentile speed, not the mean,
                          # so slow traffic / waiting for friends counts less


@dataclass
class Point:
    t: datetime
    lat: float
    lon: float
    ele: float | None


@dataclass
class Window:
    dist_m: float
    dz_m: float
    dt_s: float

    @property
    def grade_pct(self) -> float:
        return 100.0 * self.dz_m / self.dist_m

    @property
    def speed_kmh(self) -> float:
        return 3.6 * self.dist_m / self.dt_s

    @property
    def vam_mh(self) -> float:
        return 3600.0 * self.dz_m / self.dt_s


@dataclass
class RideSummary:
    name: str
    distance_km: float = 0.0
    moving_time_h: float = 0.0
    ascent_m: float = 0.0
    descent_m: float = 0.0
    lift_windows: int = 0
    windows: list[Window] = field(default_factory=list)


# ---------------------------------------------------------------- reading
def read_gpx(path: Path) -> list[list[Point]]:
    import gpxpy
    with open(path, encoding="utf-8") as fh:
        gpx = gpxpy.parse(fh)
    segs = []
    for trk in gpx.tracks:
        for seg in trk.segments:
            pts = [Point(p.time, p.latitude, p.longitude, p.elevation)
                   for p in seg.points if p.time is not None]
            if pts:
                segs.append(pts)
    return segs


def read_fit(path: Path) -> list[list[Point]]:
    import fitdecode
    pts = []
    with fitdecode.FitReader(str(path)) as fit:
        for frame in fit:
            if not isinstance(frame, fitdecode.FitDataMessage) or frame.name != "record":
                continue
            def get(name):
                return frame.get_value(name) if frame.has_field(name) else None
            lat, lon, t = get("position_lat"), get("position_long"), get("timestamp")
            if lat is None or lon is None or t is None:
                continue
            ele = get("enhanced_altitude") or get("altitude")
            semi = 180.0 / 2 ** 31  # FIT stores positions in semicircles
            pts.append(Point(t, lat * semi, lon * semi, ele))
    return [pts] if pts else []


def read_any(path: Path) -> list[list[Point]]:
    ext = path.suffix.lower()
    if ext == ".gpx":
        return read_gpx(path)
    if ext == ".fit":
        return read_fit(path)
    raise ValueError(f"{path.name}: only .gpx and .fit are supported")


# ---------------------------------------------------------------- geometry
def haversine_m(lat1, lon1, lat2, lon2):
    r = 6371000.0
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dp, dl = p2 - p1, np.radians(lon2 - lon1)
    a = np.sin(dp / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * r * np.arcsin(np.sqrt(a))


def split_on_gaps(seg: list[Point]) -> list[list[Point]]:
    out, cur = [], [seg[0]]
    for a, b in zip(seg, seg[1:]):
        if (b.t - a.t).total_seconds() > MAX_GAP_S:
            out.append(cur)
            cur = []
        cur.append(b)
    out.append(cur)
    return [s for s in out if len(s) > 2]


def windows_for_segment(seg: list[Point]) -> list[Window]:
    if any(p.ele is None for p in seg):
        return []
    lat = np.array([p.lat for p in seg]); lon = np.array([p.lon for p in seg])
    ele = np.array([p.ele for p in seg], dtype=float)
    t = np.array([(p.t - seg[0].t).total_seconds() for p in seg])
    step = haversine_m(lat[:-1], lon[:-1], lat[1:], lon[1:])
    d = np.concatenate([[0.0], np.cumsum(step)])
    if d[-1] < WINDOW_M:
        return []
    # resample elevation onto a regular distance grid and smooth it
    grid = np.arange(0.0, d[-1], 5.0)
    e = np.interp(grid, d, ele)
    k = max(1, int(ELEV_SMOOTH_M / 5.0))
    e = np.convolve(np.pad(e, (k, k), mode="edge"), np.ones(2 * k + 1) / (2 * k + 1), "valid")
    tg = np.interp(grid, d, t)
    wins = []
    n = int(WINDOW_M / 5.0)
    for i in range(0, len(grid) - n, n):
        dist, dz, dt = grid[i + n] - grid[i], e[i + n] - e[i], tg[i + n] - tg[i]
        if dt > 0:
            wins.append(Window(dist, dz, dt))
    return wins


def summarise(path: Path) -> RideSummary:
    rs = RideSummary(path.name)
    for seg in read_any(path):
        for part in split_on_gaps(seg):
            for w in windows_for_segment(part):
                if w.speed_kmh < STOP_SPEED_KMH:
                    continue
                if w.dz_m > 0 and w.vam_mh > LIFT_VAM_MH:
                    rs.lift_windows += 1
                    continue
                rs.windows.append(w)
                rs.distance_km += w.dist_m / 1000
                rs.moving_time_h += w.dt_s / 3600
                if w.dz_m > 0:
                    rs.ascent_m += w.dz_m
                else:
                    rs.descent_m -= w.dz_m
    return rs


# ---------------------------------------------------------------- scoring
def interp_score(value: float, anchors) -> float:
    xs = [a[0] for a in anchors]; ys = [a[1] for a in anchors]
    if value <= xs[0]:
        # below the Beginner anchor still counts as 1.0 (floor)
        return 1.0
    return float(np.clip(np.interp(value, xs, ys, right=ys[-1]), 1.0, 4.0))


def level_name(score: float) -> str:
    return LEVELS[min(3, max(0, int(math.floor(score + 1e-9)) - 1))]


def estimate(rides: list[RideSummary], ebike: bool = False) -> dict:
    wins = [w for r in rides for w in r.windows]
    reasons, warnings = [], []

    # --- climbing
    climbs = [w for w in wins if w.grade_pct > 5]
    climb = None
    if len(climbs) >= MIN_WINDOWS_PER_BIN:
        vam = float(np.percentile([w.vam_mh for w in climbs], SPEED_PERCENTILE))
        climb_m = sum(w.dz_m for w in climbs)
        anchors = CLIMB_ANCHORS_EBIKE if ebike else CLIMB_ANCHORS
        climb = {"vam_mh": round(vam), "evidence_m_climbed": round(climb_m),
                 "score": round(interp_score(vam, anchors), 2)}
        climb["level"] = level_name(climb["score"])
        reasons.append(f"Climbs at about {vam:.0f} m/h vertical on grades over 5 % "
                       f"({climb_m:.0f} m of climbing analysed) -> {climb['level']} fitness.")
        if not ebike and vam > EBIKE_FLAG_VAM_MH:
            warnings.append("Climbing is unusually fast; if this was an e-bike, re-run with --ebike.")
    else:
        warnings.append("Not enough climbing (>5 %) in these rides to judge fitness.")

    # --- descending
    bins_out, wsum, ssum = [], 0.0, 0.0
    for lo, hi, weight, anchors in DESCENT_BINS:
        sel = [w for w in wins if lo <= w.grade_pct < hi]
        if len(sel) < MIN_WINDOWS_PER_BIN:
            continue
        v = float(np.percentile([w.speed_kmh for w in sel], SPEED_PERCENTILE))
        s = interp_score(v, anchors)
        # more evidence in a bin -> more trust, capped
        w_eff = weight * min(1.0, len(sel) / 20)
        wsum += w_eff; ssum += w_eff * s
        bins_out.append({"grade": f"{hi}% to {lo}%", "windows": len(sel),
                         "speed_kmh": round(v, 1), "score": round(s, 2)})
    descent = None
    if wsum > 0:
        score = ssum / wsum
        steepest = min((w.grade_pct for w in wins), default=0)
        descent = {"score": round(score, 2), "level": level_name(score),
                   "bins": bins_out, "steepest_window_pct": round(steepest, 1)}
        top = max(bins_out, key=lambda b: float(b["grade"].split("%")[1].replace(" to ", "")) * -1)
        reasons.append(f"Descends at {top['speed_kmh']} km/h on {top['grade']} grades "
                       f"(steepest 100 m stretch {steepest:.0f} %) -> {descent['level']} descending.")
        if steepest > -15:
            warnings.append("No descents steeper than 15 % in these rides, so technical skill on steep "
                            "trails is unproven; the descending level may be too high or too low.")
    else:
        warnings.append("Not enough descending in these rides to judge skill.")

    # --- overall
    scores = [x["score"] for x in (climb, descent) if x]
    overall = None
    if scores:
        s = min(scores)
        overall = {"score": round(s, 2), "level": level_name(s)}
        if climb and descent and abs(climb["score"] - descent["score"]) >= 1.0:
            weak = "climbing" if climb["score"] < descent["score"] else "descending"
            reasons.append(f"Overall set by the weaker side ({weak}); the gap between climbing "
                           f"and descending is a full level.")
    lifts = sum(r.lift_windows for r in rides)
    if lifts:
        warnings.append(f"{lifts} stretches looked like a lift or shuttle and were left out.")

    total_km = sum(r.distance_km for r in rides)
    total_up = sum(r.ascent_m for r in rides)
    confidence = "low" if total_km < 15 or len(rides) < 2 else ("medium" if total_km < 60 else "high")
    return {
        "overall": overall, "climbing": climb, "descending": descent,
        "confidence": confidence, "reasons": reasons, "warnings": warnings,
        "rides": [{"file": r.name, "km": round(r.distance_km, 1), "up_m": round(r.ascent_m),
                   "down_m": round(r.descent_m), "moving_h": round(r.moving_time_h, 2)}
                  for r in rides],
        "totals": {"km": round(total_km, 1), "up_m": round(total_up)},
    }


def print_report(res: dict) -> None:
    o = res["overall"]
    head = f"{o['level']} (score {o['score']})" if o else "unknown"
    print(f"Estimated level: {head}   confidence: {res['confidence']}")
    if res["climbing"]:
        print(f"  Climbing:   {res['climbing']['level']:<13} score {res['climbing']['score']}")
    if res["descending"]:
        print(f"  Descending: {res['descending']['level']:<13} score {res['descending']['score']}")
        for b in res["descending"]["bins"]:
            print(f"     {b['grade']:>14}: {b['speed_kmh']:>5} km/h  ({b['windows']} x 100 m)  score {b['score']}")
    print("Why:")
    for r in res["reasons"]:
        print("  - " + r)
    if res["warnings"]:
        print("Check:")
        for w in res["warnings"]:
            print("  - " + w)
    print("Rides: " + ", ".join(f"{r['file']} {r['km']} km +{r['up_m']} m" for r in res["rides"]))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+", type=Path)
    ap.add_argument("--ebike", action="store_true", help="rider used an e-bike")
    ap.add_argument("--json", action="store_true", help="print JSON instead of a report")
    a = ap.parse_args(argv)
    rides = [summarise(p) for p in a.files]
    res = estimate(rides, ebike=a.ebike)
    if a.json:
        print(json.dumps(res, indent=2))
    else:
        print_report(res)


if __name__ == "__main__":
    sys.exit(main())
