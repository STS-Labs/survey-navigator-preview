// The survey days that have been reviewed and cleaned (Tbilisi-Parking-Study, Parking_Routing/plan_clean),
// bundled unchanged; days are added here one by one as they are cleaned. Batumi days follow from 201.
export const SURVEY_DAYS = [
  { number: 1, file: 'data/routes/clean_day_01.gpx', hidden: true },
  { number: 2, file: 'data/routes/clean_day_02.gpx', hidden: true },
  { number: 3, file: 'data/routes/clean_day_03.gpx', hidden: true },
  { number: 4, file: 'data/routes/clean_day_04.gpx', hidden: true },
  { number: 5, file: 'data/routes/clean_day_05.gpx', hidden: true },
  { number: 6, file: 'data/routes/clean_day_06.gpx', hidden: true },
  { number: 7, file: 'data/routes/clean_day_07.gpx', hidden: true },
  { number: 8, file: 'data/routes/clean_day_08.gpx', hidden: true },
  { number: 9, file: 'data/routes/clean_day_09.gpx', hidden: true },
  { number: 10, file: 'data/routes/clean_day_10.gpx', hidden: true },
  // the extra days (12 Nov 2026): the 734 City Hall lots still to film, from the STS office
  { number: 11, file: 'data/routes/clean_day_11.gpx', hidden: true },
  { number: 12, file: 'data/routes/clean_day_12.gpx', hidden: true },
  { number: 13, file: 'data/routes/clean_day_13.gpx', hidden: true },
  // day 13 again from Guram Abramishvili St, where Zuka stays (14 Nov): the same streets, 21 km less driving
  // (number: an id only - the tile shows the name)
  { number: 131, name: 'დღე 13z', file: 'data/routes/clean_day_13z.gpx', hidden: true },
  // day 14 (19 Nov 2026): the lots still to film after days 12 and 13 were stopped before their ends
  { number: 14, file: 'data/routes/clean_day_14.gpx', hidden: true },
  // day 15 (22 Nov 2026): the lots the cameras had not captured yet after day 14 (checked against the
  // camera positions), less the lots Zuka took out of the route; replaced on 23 Nov without P-468 and CH-2378
  { number: 15, file: 'data/routes/clean_day_15.gpx', hidden: true },
  // day 16 (27 Nov 2026), the final route: the street kerbs on Zuka's 27 Nov map whose signs the cameras
  // have not caught, each driven with the kerb on the right (both sides where no kerb was filmed)
  { number: 16, file: 'data/routes/clean_day_16.gpx', hidden: true },
  // day 16 without Beri Gabriel Salosi Ave, "16 (no gs)" (27 Nov 2026): Zuka has both for the morning
  // (number: an id only - the tile shows the name)
  { number: 161, name: 'დღე 16 (no gs)', file: 'data/routes/clean_day_16ngs.gpx', hidden: true },
  // Batumi (numbers from 201, an id only - the tile shows the name; uses data/batumi-net.json)
  // day 1 (7 Dec 2026, batumi-parking routes 8e8f887): put on for Zuka to look at and practise; not yet
  // approved, may be replaced
  { number: 201, name: 'ბათუმი 1', file: 'data/routes/batumi_day_01.gpx' },
  // the turnover test loop (10 Dec 2026, for the 11 Dec camera test): Ninoshvili St by the boulevard, Melikishvili,
  // Memed Abashidze, K. Gamsakhurdia and back, 2.56 km a lap, 8 laps (20.5 km); made with tools/make_route.mjs
  { number: 202, name: 'Turnover ტესტი', file: 'data/routes/batumi_turnover_test.gpx' },
  // the bigger turnover loop (10 Dec 2026, batumi-parking-turnover routes/bigger-loops, loop B): Ninoshvili,
  // Melikishvili, Memed Abashidze, Mazniashvili, Chavchavadze, Taqaishvili, Parnavaz Mepe, Vazha-Pshavela,
  // Gorgasali, Tavdadebuli, Rustaveli roundabout, K. Gamsakhurdia; 6.53 km a lap, 6 laps (39.2 km); one
  // continuous route (Google Maps on the phone can only do it with stops)
  { number: 203, name: 'Turnover 6.5 კმ', file: 'data/routes/batumi_turnover_6_5km.gpx' },
  // turnover day 2 (11 Dec 2026, batumi-parking-turnover routes/turnover-day2): the owner's Google Maps route, turn for
  // turn - Ninoshvili, Melikishvili, Zurab Gorgiladze, Javakhishvili, Sherif Khimshiashvili SW past Grand Mall, round the
  // small roundabout and back NE, Javakhishvili, Gorgasali, Haidar Abashidze, Parnavaz Mepe, Baratashvili, Zubalashvili,
  // K. Gamsakhurdia, Rustaveli roundabout, K. Gamsakhurdia; one lap, 9.73 km. Two of its turns are banned in OSM and
  // driven by Google Maps (plan_check lists them): Javakhishvili straight on SE at the McDrive, Baratashvili left onto
  // Zubalashvili
  { number: 204, name: 'Turnover day 2', file: 'data/routes/batumi_turnover_day2.gpx' },
  // days 2-13 (10 Dec 2026, Zuka's OK the same day): plan (iii) at W = 10 m, the "fewest" days 02-13 of
  // batumi-parking routes commit a574685 (routes/out/city/option3/w10/fewest/dayNN/route.gpx), bundled unchanged.
  // Numbered 210 + the day (204-211 are left for more turnover loops)
  { number: 212, name: 'ბათუმი 2', file: 'data/routes/batumi_day_02.gpx' },
  { number: 213, name: 'ბათუმი 3', file: 'data/routes/batumi_day_03.gpx' },
  { number: 214, name: 'ბათუმი 4', file: 'data/routes/batumi_day_04.gpx' },
  { number: 215, name: 'ბათუმი 5', file: 'data/routes/batumi_day_05.gpx' },
  // 216-222 ("ბათუმი 6" ... "ბათუმი 12") were taken off on 17 Dec 2026 (Zuka's decision): those days were cleaned
  // on the routes' clean-up page and what was left merged into ბათუმი 17 and 18 below. Their files are gone from
  // data/routes (git history has them). The numbers are retired: don't give them to another route, as a phone may
  // still remember them (its saved progress, its route on the map). See RETIRED_FILES below.
  { number: 223, name: 'ბათუმი 13', file: 'data/routes/batumi_day_13.gpx' },
  // days 17 and 18 (17 Dec 2026, Zuka's OK the same day): what was left of days 6-12 (and of the merged days 14-16
  // in between) after the clean-up, merged into two days; batumi-parking routes/out/city/option3/w10/cleanup/
  // merged_v2/dayNN/route.gpx, bundled unchanged. Numbered 210 + the day as above (days 14-16, 224-226, never came
  // to the app)
  { number: 227, name: 'ბათუმი 17', file: 'data/routes/batumi_day_17.gpx' },
  { number: 228, name: 'ბათუმი 18', file: 'data/routes/batumi_day_18.gpx' },
];

// The tiles on the choose-day screen: only the days not marked hidden. Hidden days keep their files, their saved
// progress and their coverage (SURVEY_DAYS still holds them); they are just not offered. Since 10 Dec 2026 only
// the Batumi days are shown.
export const PICKER_DAYS = SURVEY_DAYS.filter((day) => !day.hidden);

// The files of the days taken off (216-222, 17 Dec 2026), as the app fingerprints a route's text (hashText in js/core.js;
// each file had one version, 8cf72db). A phone whose route in hand is one of them opens on the list of routes instead,
// as a new phone does (js/app.js, boot); its saved progress stays on the phone, unused.
export const RETIRED_FILES = ['1uoizks', 'm7k91r', '3upxq4', 'loxqpf', 'miq0f', '1fyzgak', 'oaaclf'];

export async function loadSurveyDay(number) {
  const entry = SURVEY_DAYS.find((day) => day.number === number);
  if (!entry) throw new Error('unknown-day');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(entry.file, { signal: controller.signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}
