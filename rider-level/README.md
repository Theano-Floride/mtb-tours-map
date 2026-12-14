# Rider level estimator, v1 prototype

Give it a rider's past rides (GPX or FIT, with timestamps and elevation). It returns a level from
Beginner to Expert, separate climbing and descending levels, and the reasons in plain words.

```
pip install gpxpy fitdecode numpy
python rider_level.py ride1.gpx ride2.fit            # readable report
python rider_level.py ride1.gpx ride2.fit --json     # for the web service
python rider_level.py ride.gpx --ebike               # e-bike rider
```

## How it works

1. Each ride is split where the recording paused for over 60 s. Elevation is resampled every 5 m
   and smoothed over about 50 m, because GPS elevation is noisy.
2. The track is cut into 100 m windows. For each window: gradient, speed, and vertical speed.
   Windows under 2 km/h (standing) are dropped. Climbs faster than 2000 m/h vertical are treated
   as a lift or shuttle and dropped.
3. **Climbing (fitness):** the rider's 75th percentile vertical speed (VAM, m/h) on grades over 5 %.
4. **Descending (skill):** the 75th percentile speed in each descent gradient band
   (-3 to -6 %, -6 to -10 %, -10 to -15 %, -15 to -25 %, steeper than -25 %). Steeper bands count
   more, because speed on steep ground says more about technique than speed on a fire road.
5. Each is placed on a 1.0 to 4.0 scale. **Overall = the weaker of the two**, because on a group
   tour the weaker side is what holds a rider back.
6. Confidence is low under 15 km or a single ride, medium under 60 km, otherwise high.

The 75th percentile is used instead of the average so that waiting for friends or a slow
crowd does not pull the rider down too much.

## Guesses that need your input (all thresholds are first guesses)

| Level | Climb VAM >5 % (m/h) | Descent -10 to -15 % (km/h) | Descent -15 to -25 % (km/h) |
|---|---|---|---|
| Beginner | 300 | 8 | 6 |
| Intermediate | 550 | 12 | 9 |
| Advanced | 800 | 17 | 13 |
| Expert | 1050 | 23 | 18 |

E-bike climbing anchors: 600 / 900 / 1200 / 1500 m/h. Above 1300 m/h on a normal bike the
report suggests the ride may have been on an e-bike.

## Known limits

- GPS cannot see the trail. 20 km/h on a smooth -12 % fire road and on a rooty -12 % single track
  look the same. Once the trail map exists, matching rides to the guide's graded trails will fix
  this: speed on a trail graded "black" counts more than on a "blue".
- Short, very steep features (drops, steps) are shorter than 100 m and get averaged out.
- Phone GPS elevation is poor; a barometric device (most Garmin units) gives better gradients.
- FIT reading is written but not yet tested on a real file.
- Tested only on synthetic rides (`samples/`), which were built to match the thresholds, so the
  test proves the pipeline works, not that the thresholds are right.

## Next steps

1. Run it on real rides from 3 to 5 riders whose level the guide already knows, and tune the table.
2. Match ride windows to the guide's trails and their grades.
3. Wrap it as an upload endpoint in the web service.
