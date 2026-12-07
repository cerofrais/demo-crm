import {
  checkbox,
  inBox,
  marks,
  on,
  onLines,
  rect,
  rule,
  rules,
  type FormLayout,
  type MarksSpot,
  type TextSpot,
} from "./pdf-layout-types";

const FILE = "physio-assessment.pdf";

const line = (x0: number, x1: number, y: number) => onLines([rule(x0, x1, y)]);
const full = (ys: number[]) => onLines(rules(36, 558.6, ys));
/** Lines that begin after a printed caption and then run the full width. */
const captioned = (x0: number, first: number, rest: number[], x1 = 558.6) =>
  onLines([rule(x0, x1, first), ...rules(36, x1, rest)]);
/** One of the pain-assessment blocks beside the body drawing. */
const pain = (x0: number, ys: [number, number, number]) =>
  onLines([rule(x0, 207.4, ys[0]), rule(36, 207.4, ys[1]), rule(36, 207.4, ys[2])], { size: 8.5, min: 6.5 });

const cell = (x0: number, y0: number, x1: number, y1: number, opts: { size?: number; min?: number } = {}): TextSpot =>
  inBox(rect(x0 + 3, y0 + 1, x1 - 3, y1 - 1), { size: 8.5, min: 6, valign: "middle", ...opts });

const POSTURE_ROWS = { anterior: [557.8, 592.8], posterior: [592.8, 628.7], lateral: [628.7, 664.6] } as const;
const SENSORY_ROWS = { superficial: [165.3, 200.2], deep: [200.2, 235.1] } as const;
const REFLEX_ROWS = { btr: [287, 304.6], ttr: [304.6, 322.3], ktr: [322.3, 339.9], atr: [339.9, 357.6] } as const;
const BALANCE_ROWS = { row1: [439.8, 457.4], row2: [457.4, 475.1] } as const;
const MOTOR_ROWS = [737.4, 758.4, 779.5, 801.2];

type Rows = Record<string, readonly [number, number]>;
const table = (
  rows: Rows,
  columns: (y0: number, y1: number) => Record<string, TextSpot | MarksSpot>,
): Record<string, Record<string, TextSpot | MarksSpot>> =>
  Object.fromEntries(Object.entries(rows).map(([key, [y0, y1]]) => [key, columns(y0, y1)]));

/** The printed "+  -  Normal" of one side of one reflex. */
const reflex = (y0: number, y1: number, plus: number, minus: number, normal: [number, number]): MarksSpot =>
  marks({
    "+": { ring: rect(plus - 7, y0 + 3, plus + 7, y1 - 3) },
    "-": { ring: rect(minus - 7, y0 + 3, minus + 7, y1 - 3) },
    Normal: { ring: rect(normal[0], y0 + 3, normal[1], y1 - 3) },
  });

/** An electrotherapy cell: the space under its printed name. */
const modality = (x0: number, x1: number, top: number, bottom: number) =>
  inBox(rect(x0 + 4, top + 15, x1 - 4, bottom - 1.5), { size: 8, min: 6 });

export const PHYSIO_ASSESSMENT_LAYOUT: FormLayout = {
  pages: [0, 1, 2, 3].map((index) => ({ file: FILE, index })),
  uhid: [0, 1, 2, 3].map((page) => ({ page, box: rect(497, 106.5, 592, 118) })),
  extraSheetCover: {
    box: rect(30, 122, 565, 690),
    note: ["Additional motor examination rows.", "The other sections of this page are recorded on its first sheet."],
  },
  fields: {
    // Not on the paper form; set apart under the Client ID box.
    assessmentDate: on(0, inBox(rect(414, 134, 575, 147), { size: 8.5, caption: "Assessment date: " })),
    name: on(0, line(73.7, 558.6, 167.3)),
    dateOfAdmission: on(0, line(133.7, 287.6, 187.3)),
    dateOfDischarge: on(0, line(385.8, 558.6, 187.3)),
    gender: on(0, line(80.2, 215.7, 207.2)),
    age: on(0, line(245.3, 395.5, 207.2)),
    occupation: on(0, line(464.3, 558.6, 207.2)),
    consultingDoctor: on(0, line(133.5, 558.6, 227.2)),
    diagnosis: on(0, captioned(91.1, 247.2, [267.2, 287.1])),
    chiefComplaint: on(0, captioned(124.3, 307.1, [327.1, 347.1])),
    orthoHistory: on(0, full([385, 405, 425])),
    surgicalHistory: on(0, full([464.9, 484.9, 504.9])),
    painSide: on(0, pain(65, [550.8, 568.8, 586.7])),
    painSite: on(0, pain(62.2, [604.7, 622.7, 640.7])),
    painOnset: on(0, pain(72.6, [658.6, 676.6, 694.6])),
    painDuration: on(0, pain(86.8, [712.6, 730.6, 748.5])),
    painType: on(0, pain(66.6, [766.5, 784.5, 802.5])),

    painPre: on(1, {
      kind: "scale",
      variant: "pre",
      partner: "painPost",
      centers: [51.8, 94.6, 137.5, 180.3, 223.1, 265.9, 308.7, 351.45, 394.25, 437, 479.8],
      y: 183.4,
      value: line(118.1, 287.7, 159.4),
    }),
    painPost: on(1, {
      kind: "scale",
      variant: "post",
      partner: "painPre",
      centers: [51.8, 94.6, 137.5, 180.3, 223.1, 265.9, 308.7, 351.45, 394.25, 437, 479.8],
      y: 183.4,
      value: line(378, 558.6, 159.4),
    }),
    aggravatingFactors: on(1, captioned(137.4, 263.1, [283], 559.1)),
    relievingFactors: on(1, captioned(122.9, 303, [323], 559.1)),
    built: on(
      1,
      marks({
        Ectomorphic: checkbox(140.8, 359.8, 12.8),
        Mesomorphic: checkbox(288, 359.8, 12.8),
        Endomorphic: checkbox(435.5, 359.8, 12.8),
      }),
    ),
    gait: on(1, line(63.5, 559.1, 391.1)),
    deformities: on(1, line(101, 559.1, 411.1)),
    scar: on(1, line(64.6, 559.1, 431.1)),
    limbLength: on(1, captioned(177.7, 451, [471], 559.1)),
    tenderness: on(1, line(99.3, 559.1, 491)),
    temperature: on(1, line(107.2, 559.1, 511)),
    swelling: on(1, line(85.8, 559.1, 530.9)),
    posture: on(1, {
      kind: "table",
      cells: table(POSTURE_ROWS, (y0, y1) => ({ sitting: cell(210, y0, 383.8, y1), standing: cell(383.8, y0, 557.8, y1) })),
    }),
    motor: on(1, {
      kind: "repeat",
      slots: [0, 1, 2].map((i) => ({
        muscleTesting: cell(36.1, MOTOR_ROWS[i], 297.2, MOTOR_ROWS[i + 1], { size: 8 }),
        rangeOfMotion: cell(297.2, MOTOR_ROWS[i], 558.3, MOTOR_ROWS[i + 1], { size: 8 }),
      })),
    }),

    sensory: on(2, {
      kind: "table",
      cells: table(SENSORY_ROWS, (y0, y1) => ({
        right: cell(166.6, y0, 297.2, y1),
        left: cell(297.2, y0, 427.7, y1),
        specification: cell(427.7, y0, 558.3, y1),
      })),
    }),
    reflexes: on(2, {
      kind: "table",
      cells: table(REFLEX_ROWS, (y0, y1) => ({
        right: reflex(y0, y1, 114.3, 140.2, [155.5, 192.5]),
        left: reflex(y0, y1, 238.2, 263.7, [278.8, 315.8]),
        comments: cell(348.8, y0, 559.1, y1, { size: 8 }),
      })),
    }),
    babinski: on(2, inBox(rect(112, 358.5, 555, 374.5), { size: 8.5, min: 6, valign: "middle" })),
    balance: on(2, {
      kind: "table",
      cells: table(BALANCE_ROWS, (y0, y1) => ({ dynamic: cell(36.1, y0, 297.2, y1), static: cell(297.2, y0, 558.3, y1) })),
    }),
    coordination: on(2, captioned(127.3, 499.2, [519.2, 539.1], 559.1)),
    investigationReports: on(2, captioned(171.9, 559.1, [579.1, 599.1, 619, 639], 559.1)),
    specialTest: on(2, captioned(112.3, 659, [679, 698.9], 559.1)),
    finalDiagnosis: on(2, captioned(100.1, 718.9, [738.9, 758.9, 778.9, 798.8], 559.1)),

    electrotherapy: on(3, {
      kind: "table",
      cells: {
        tens: { details: modality(36.1, 166.5, 168.2, 204.2) },
        ift: { details: modality(166.5, 296.9, 168.2, 204.2) },
        us: { details: modality(296.9, 427.3, 168.2, 204.2) },
        swd: { details: modality(427.3, 557.8, 168.2, 204.2) },
        irr: { details: modality(36.1, 166.5, 204.2, 240) },
        es: { details: modality(166.5, 296.9, 204.2, 240) },
        pwb: { details: modality(296.9, 427.3, 204.2, 240) },
      },
    }),
    traction: on(3, {
      kind: "table",
      cells: {
        cervical: { details: cell(158.3, 276.1, 558.6, 297.3) },
        lumbar: { details: cell(158.3, 297.3, 558.6, 318.7) },
      },
    }),
    exercisePlan: on(3, full([366, 386, 405.9, 425.9, 445.9, 465.9, 485.8, 505.8, 525.8, 545.8, 565.7])),
    manualTechniques: on(3, full([607.7, 627.7, 647.6])),
    homeAdvice: on(3, full([689.6, 709.6, 730.7])),
    doctorName: on(3, line(36, 251.7, 797.7)),
  },
};
