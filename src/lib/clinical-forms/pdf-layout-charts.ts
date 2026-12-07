/** The three sheets that repeat: therapy chart, daily follow-up, physiotherapy progression. */
import {
  checkbox,
  inBox,
  marks,
  on,
  onLines,
  rect,
  rule,
  wordsOnLine,
  type FormLayout,
  type Mark,
  type MarksSpot,
  type Rect,
  type ScalarSpot,
} from "./pdf-layout-types";

// ---------------------------------------------------------------------------
// Therapy chart — four day blocks to a sheet
// ---------------------------------------------------------------------------

const CHART_FILE = "therapy-chart-and-daily-follow-up.pdf";

/** How far below the first day block each of the four sits. */
const BLOCK_OFFSETS = [0, 186.9, 373, 559.9];

/** Tops of the twelve checkbox rows of the first block. */
const ROW = [101.7, 114, 126.2, 138.6, 151.2, 165.3, 177.5, 189.7, 201.9, 214, 226.5, 239.1];
const BOX = 7.7;

function therapyDay(dy: number): Record<string, ScalarSpot> {
  const box = (x: number, row: number): Mark => checkbox(x, ROW[row] + dy, BOX);
  const boxRect = (x: number, row: number): Rect => rect(x, ROW[row] + dy, x + BOX, ROW[row] + dy + BOX);
  /** Checkboxes in a column, from the given row downwards. */
  const column = (x: number, options: string[], from = 0): Record<string, Mark> =>
    Object.fromEntries(options.map((option, i) => [option, box(x, from + i)]));
  /** A printed "a/b/c" list: ring the chosen words and tick the line's box. */
  const areas = (top: number, tick: Rect, spans: Record<string, readonly [number, number]>): MarksSpot =>
    marks(wordsOnLine(top + dy + 0.4, top + dy + 7.9, spans), tick);

  /** Nk/Bk/Shld/… is printed on three lines, each starting somewhere else.
   *  Spans are listed in the order of BODY_PARTS_JOINTS. */
  const joints = (spans: readonly (readonly [number, number])[]): Record<string, readonly [number, number]> =>
    Object.fromEntries(["Nk", "Bk", "Shld", "Hips", "Fingers", "Wrist", "Elbows", "Knees", "Ankles", "Feet"].map((part, i) => [part, spans[i]]));

  return {
    date: inBox(rect(43, 237.5 + dy, 101, 249.5 + dy), { size: 7.5, min: 6 }),
    specialInstructions: inBox(rect(123, 73.6 + dy, 573, 86.4 + dy), { size: 7.5, min: 5.5, valign: "middle" }),
    cleansing: marks(column(23.1, ["Warm Water Enema", "Coffee Enema", "Neem Enema", "BTM Enema", "Castor Oil Enema", "MPK - ABD/ Eyes"])),
    morning: marks({
      ...column(105.8, ["DD", "TSM", "ABH", "HSM", "DTM", "UDHV", "FVM", "MM", "BBM", "PPS", "CPS", "LDM"]),
      ...column(144.8, [
        "C Irrigation", "Pizhichil", "Reflex M", "Scrub M", "S Glow M", "Navara",
        "Balinese M", "Lomi Lomi M", "Shirodhara", "Thai M", "St Bath", "F Mud Bath",
      ]),
    }),
    noon: marks({
      ...column(203.7, ["FID", "OZONE", "Thalam", "Nasyam", "FR", "SITZ B", "CO Pk", "DD", "GH Pk / KD Pk", "OGGT Compress", "Sarvanga Lepam"]),
      ...column(251.4, ["Shiro / Takra", "Karnapuran", "CW / EBW", "Spinal Spray", "H.F & A.B", "Plantain B", "Mustard Pk", "H Foot B"]),
      ...column(317.7, ["F Mud Bath", "Ice Massage", "HD. NK. SH M", "Min Bath / UWM"]),
      ...column(394, ["Ganji Turmeric Bath", "K Padabhyangam", "Sarvanga Takradhara", "Herbal / Glow face Pk"]),
    }),
    cwPack: areas(151.4, boxRect(317.7, 4), {
      abd: [377.1, 389.4],
      chest: [391.8, 408.7],
      thigh: [411.1, 427.8],
      calf: [430.1, 440.9],
      knees: [443.3, 462.3],
    }),
    vm: areas(165.6, boxRect(317.7, 5), {
      abd: [341.4, 354],
      Hips: [356, 370.2],
      Sides: [372.3, 389.2],
      Thighs: [391.2, 411.9],
      Arms: [414.6, 431.4],
      Calf: [433.3, 446.1],
    }),
    vasti: areas(177.9, boxRect(317.7, 6), {
      Kati: [346.1, 358.6],
      Greeva: [360.5, 382.3],
      Janu: [384.1, 399.5],
      Uro: [401.5, 412.9],
      Shiro: [415, 431.4],
      Pristha: [433.5, 455.5],
      Udara: [457.5, 476.7],
      Netra: [478.7, 496.8],
    }),
    partialOil: areas(190.2, boxRect(317.7, 7), {
      Abd: [372.1, 384.9],
      Hips: [387.1, 401.2],
      Sides: [403.4, 420.1],
      Back: [422.3, 438],
      Thighs: [440.1, 460.7],
      Arms: [462.8, 479.5],
      Calf: [481.5, 494.3],
    }),
    partialUdhv: areas(202.5, boxRect(281.9, 8), {
      Abd: [352.8, 365.7],
      Hips: [367.8, 382],
      Sides: [384.1, 400.9],
      Back: [403, 418.7],
      Thighs: [420.8, 441.4],
      Arms: [443.6, 460.2],
      Calf: [462.3, 475.1],
    }),
    pichu: areas(
      214.8,
      boxRect(281.9, 9),
      joints([[315.6, 324.1], [326.1, 334.5], [336.5, 351], [353.1, 367.3], [369.3, 392.3], [394.4, 410.4], [412.5, 435.3], [437.4, 456.8], [458.8, 480], [482.1, 496.5]]),
    ),
    // This line spells the shoulder "Shd".
    acvPack: areas(
      227.1,
      boxRect(281.9, 10),
      joints([[320.6, 329.1], [331.1, 339.5], [341.6, 354.2], [356.3, 370.5], [372.6, 395.5], [397.6, 413.7], [415.7, 438.6], [440.6, 460], [462.1, 483.3], [485.3, 499.8]]),
    ),
    myxil: areas(
      239.4,
      boxRect(203.7, 11),
      joints([[276.6, 285.2], [287.2, 295.6], [297.7, 312.1], [314.2, 328.4], [330.5, 353.4], [355.5, 371.5], [373.6, 396.5], [398.5, 417.9], [419.9, 441.2], [443.2, 457.6]]),
    ),
    special: marks(
      column(512.1, ["Consultation", "Raaga", "Physio", "Cardio", "Acupuncture", "Yoga Consult", "P Yoga", "LSP / Vaman", "Cupping", "E Healing"]),
    ),
  };
}

export const THERAPY_CHART_LAYOUT: FormLayout = {
  pages: [{ file: CHART_FILE, index: 0 }],
  // The chart has no printed box; a loose sheet still has to say whose it is.
  uhid: [{ page: 0, box: rect(340, 39.5, 575, 52), caption: "Client ID / Admission No: ", align: "right" }],
  fields: {
    guestName: on(0, onLines([rule(87.7, 297.8, 67.3)])),
    consultingDoctor: on(0, onLines([rule(398.2, 575.4, 67.3)])),
    days: on(0, { kind: "repeat", slots: BLOCK_OFFSETS.map(therapyDay) }),
  },
};

// ---------------------------------------------------------------------------
// Daily follow-up — four entries to a sheet
// ---------------------------------------------------------------------------

interface FollowUpBlock {
  date: number;
  /** The six row rules plus the bottom one. */
  rows: number[];
  /** Baseline just under "Notes :" and the two ruled lines. */
  notes: [number, number, number];
}

const FOLLOW_UP_BLOCKS: FollowUpBlock[] = [
  { date: 51.8, rows: [65.2, 82.7, 100.5, 118.1, 135.8, 153.5, 171.1], notes: [191, 206.6, 223.5] },
  { date: 249.4, rows: [262.8, 280.4, 298.1, 315.8, 333.4, 351.1, 368.7], notes: [389, 404.2, 421.1] },
  { date: 440.6, rows: [454, 471.7, 489.3, 507, 524.6, 542.3, 560], notes: [580, 595.4, 612.4] },
  { date: 638.3, rows: [651.6, 669.3, 686.9, 704.6, 722.3, 739.9, 757.6], notes: [778, 793, 810] },
];

function followUpEntry({ date, rows, notes }: FollowUpBlock): Record<string, ScalarSpot> {
  const cell = (x0: number, x1: number, row: number) =>
    inBox(rect(x0 + 3, rows[row] + 0.8, x1 - 2, rows[row + 1] - 0.8), { size: 8.5, min: 6.5, valign: "middle" });
  const left = (row: number) => cell(99.6, 216.6, row);
  const right = (row: number) => cell(328.2, 558, row);
  return {
    date: onLines([rule(66.9, 295, date)]),
    time: onLines([rule(332.2, 556.4, date)]),
    weight: left(0),
    bp: left(1),
    pulse: left(2),
    bloodSugar: left(3),
    rr: left(4),
    spo2: left(5),
    appetite: right(0),
    bowels: right(1),
    sleep: right(2),
    micturition: right(3),
    gymWalking: right(4),
    yogaMeditation: right(5),
    notes: onLines([rule(70, 558.8, notes[0]), rule(36, 558.8, notes[1]), rule(36, 558.8, notes[2])], { size: 8.5, min: 6.5 }),
  };
}

export const DAILY_FOLLOW_UP_LAYOUT: FormLayout = {
  pages: [{ file: CHART_FILE, index: 1 }],
  uhid: [{ page: 0, box: rect(398, 22, 512, 33.5) }],
  // The paper has nowhere for the name.
  guestName: [{ page: 0, box: rect(36, 4, 380, 16), caption: "Guest: " }],
  fields: {
    entries: on(0, { kind: "repeat", slots: FOLLOW_UP_BLOCKS.map(followUpEntry) }),
  },
};

// ---------------------------------------------------------------------------
// Physiotherapy progression — ten sessions to a sheet
// ---------------------------------------------------------------------------

const SESSION_ROWS = [230.3, 284, 336.7, 389.5, 444.6, 497.3, 554.9, 615.9, 676.9, 737.9, 798.9];

function session(i: number): Record<string, ScalarSpot> {
  const top = SESSION_ROWS[i];
  const bottom = SESSION_ROWS[i + 1];
  const cell = (x0: number, x1: number, y0 = top, y1 = bottom) => inBox(rect(x0 + 2.5, y0 + 1.5, x1 - 2.5, y1 - 1.5), { size: 8, min: 6 });
  return {
    sessionName: cell(36.1, 135.4),
    date: cell(135.4, 215.7, top, top + 18),
    time: cell(135.4, 215.7, top + 18, top + 36),
    treatment: cell(215.7, 398.4),
    comments: cell(398.4, 485.8),
    // The lower part of "Name and Signature" is left for the signature.
    physiotherapist: cell(485.8, 558.5, top, top + 30),
  };
}

export const PHYSIO_PROGRESSION_LAYOUT: FormLayout = {
  pages: [{ file: "physio-progression.pdf", index: 0 }],
  uhid: [{ page: 0, box: rect(497, 106.5, 592, 118) }],
  fields: {
    name: on(0, onLines([rule(73.3, 558.6, 154.1)])),
    consultingDoctor: on(0, onLines([rule(133.4, 558.6, 176.1)])),
    sessions: on(0, { kind: "repeat", slots: Array.from({ length: 10 }, (_, i) => session(i)) }),
  },
};
