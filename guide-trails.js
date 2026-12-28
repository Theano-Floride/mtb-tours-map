// A guide's saved trails (table guide_trails), shared by the trail map and the tour planner.

const COUNTRY_CODES = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ '
  + 'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY '
  + 'HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY '
  + 'MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW '
  + 'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (code) => (code ? countryNames.of(code) : '');
const COUNTRIES = COUNTRY_CODES.map((code) => ({ code, name: countryName(code) }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

// The regions already used in a country, in alphabetical order.
const regionsIn = (trails, country) => [...new Set(trails.filter((t) => t.country === country && t.region).map((t) => t.region))]
  .sort((a, b) => a.localeCompare(b));

// Keeps one spelling per region: "troodos " becomes the "Troodos" that is already there.
function tidyRegion(trails, country, typed) {
  const region = typed.trim().replace(/\s+/g, ' ');
  return regionsIn(trails, country).find((r) => r.toLowerCase() === region.toLowerCase()) ?? region;
}

// Supabase answers with at most 1000 rows at a time.
async function loadGuideTrails(db, columns) {
  const all = [];
  for (let page = []; !all.length || page.length === 1000;) {
    const { data, error } = await db.from('guide_trails').select(columns).order('created_at').order('id').range(all.length, all.length + 999);
    if (error) throw error;
    page = data;
    all.push(...page);
    if (!page.length) break;
  }
  return all;
}
