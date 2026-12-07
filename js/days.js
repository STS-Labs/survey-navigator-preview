// The survey days that have been reviewed and cleaned (Tbilisi-Parking-Study, Parking_Routing/plan_clean),
// bundled unchanged; days are added here one by one as they are cleaned. Batumi days follow from 201.
export const SURVEY_DAYS = [
  { number: 1, file: 'data/routes/clean_day_01.gpx' },
  { number: 2, file: 'data/routes/clean_day_02.gpx' },
  { number: 3, file: 'data/routes/clean_day_03.gpx' },
  { number: 4, file: 'data/routes/clean_day_04.gpx' },
  { number: 5, file: 'data/routes/clean_day_05.gpx' },
  { number: 6, file: 'data/routes/clean_day_06.gpx' },
  { number: 7, file: 'data/routes/clean_day_07.gpx' },
  { number: 8, file: 'data/routes/clean_day_08.gpx' },
  { number: 9, file: 'data/routes/clean_day_09.gpx' },
  { number: 10, file: 'data/routes/clean_day_10.gpx' },
  // the extra days (12 Nov 2026): the 734 City Hall lots still to film, from the STS office
  { number: 11, file: 'data/routes/clean_day_11.gpx' },
  { number: 12, file: 'data/routes/clean_day_12.gpx' },
  { number: 13, file: 'data/routes/clean_day_13.gpx' },
  // day 13 again from Guram Abramishvili St, where Zuka stays (14 Nov): the same streets, 21 km less driving
  // (number: an id only - the tile shows the name)
  { number: 131, name: 'დღე 13z', file: 'data/routes/clean_day_13z.gpx' },
  // day 14 (19 Nov 2026): the lots still to film after days 12 and 13 were stopped before their ends
  { number: 14, file: 'data/routes/clean_day_14.gpx' },
  // day 15 (22 Nov 2026): the lots the cameras had not captured yet after day 14 (checked against the
  // camera positions), less the lots Zuka took out of the route; replaced on 23 Nov without P-468 and CH-2378
  { number: 15, file: 'data/routes/clean_day_15.gpx' },
  // day 16 (27 Nov 2026), the final route: the street kerbs on Zuka's 27 Nov map whose signs the cameras
  // have not caught, each driven with the kerb on the right (both sides where no kerb was filmed)
  { number: 16, file: 'data/routes/clean_day_16.gpx' },
  // day 16 without Beri Gabriel Salosi Ave, "16 (no gs)" (27 Nov 2026): Zuka has both for the morning
  // (number: an id only - the tile shows the name)
  { number: 161, name: 'დღე 16 (no gs)', file: 'data/routes/clean_day_16ngs.gpx' },
  // Batumi (numbers from 201, an id only - the tile shows the name; uses data/batumi-net.json)
  // day 1 (7 Dec 2026, batumi-parking routes 8e8f887): put on for Zuka to look at and practise; not yet
  // approved, may be replaced
  { number: 201, name: 'ბათუმი 1', file: 'data/routes/batumi_day_01.gpx' },
];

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
