import {
  checkbox,
  inBox,
  marks,
  on,
  onLines,
  rect,
  rule,
  rules,
  word,
  wordsOnLine,
  type FormLayout,
  type Placement,
} from "./pdf-layout-types";

const FIRST = "guest-admission-pages-1-4.pdf";
const SECOND = "guest-admission-pages-5-6.pdf";

/** "Yes / No" printed at the right of a screening question. */
const yesNo = (page: number, top: number, detail: [number, number, number]): Placement =>
  on(page, {
    kind: "yesno",
    yes: word(504, 520.4, top, top + 12.2),
    no: word(528.9, 543, top, top + 12.2),
    detail: onLines([rule(detail[0], 558.6, detail[1]), rule(36, 558.6, detail[2])]),
  });

const full = (ys: number[]) => onLines(rules(36, 558.6, ys));
const line = (x0: number, x1: number, y: number) => onLines([rule(x0, x1, y)]);
/** A cell of the vitals strip on page 4. */
const vital = (x0: number, x1: number) => inBox(rect(x0, 343.6, x1, 360.6), { align: "center", valign: "middle" });
/** A personal-history list on page 2. */
const history = (top: number, spans: Record<string, readonly [number, number]>) => on(1, marks(wordsOnLine(top, top + 12.5, spans)));

export const GUEST_ADMISSION_LAYOUT: FormLayout = {
  pages: [
    { file: FIRST, index: 0 },
    { file: FIRST, index: 1 },
    { file: FIRST, index: 2 },
    { file: FIRST, index: 3 },
    { file: SECOND, index: 0 },
    { file: SECOND, index: 1 },
  ],
  uhid: [0, 1, 2, 3, 4, 5].map((page) => ({ page, box: rect(497, 106.5, 592, 118) })),
  fields: {
    name: on(0, line(70.9, 395.5, 161.9)),
    dateOfBirth: on(0, { kind: "dateParts", parts: [rule(465.9, 483.9, 161.9), rule(489.8, 516.8, 161.9), rule(522.7, 558.6, 161.9)] }),
    fatherSpouseName: on(0, line(150.4, 395.5, 181.9)),
    age: on(0, line(423, 558.6, 181.9)),
    gender: on(0, line(77.4, 215.7, 201.8)),
    heightCm: on(0, line(298.6, 395.5, 201.8)),
    weightKg: on(0, line(475.9, 558.6, 201.8)),
    bloodGroup: on(0, line(103.7, 215.7, 221.8)),
    occupation: on(0, line(281.4, 395.5, 221.8)),
    maritalStatus: on(0, line(472.3, 558.6, 221.8)),
    mobile: on(0, line(118.8, 215.7, 241.8)),
    email: on(0, line(252.2, 558.6, 241.8)),
    address: on(0, onLines([rule(80.7, 558.6, 261.8), rule(36, 558.6, 281.7)])),
    emergencyContact: on(0, line(279.7, 558.6, 302.7)),
    dateOfAdmission: on(0, { kind: "dateParts", parts: [rule(131.2, 152.8, 325.7), rule(158.7, 179.7, 325.7), rule(185.7, 215.7, 325.7)] }),
    dateOfDischarge: on(0, { kind: "dateParts", parts: [rule(310.9, 332.6, 325.7), rule(338.5, 359.5, 325.7), rule(365.4, 395.5, 325.7)] }),
    roomNumber: on(0, line(476.9, 558.6, 325.7)),
    healthIssues: on(0, inBox(rect(47, 368, 293, 529), { size: 9, min: 7 })),
    currentMedications: on(0, inBox(rect(301, 368, 547, 529), { size: 9, min: 7 })),

    surgery: yesNo(0, 539.7, [156.5, 572.2, 592.2]),
    infectiousSkinDisease: yesNo(0, 603.7, [156.5, 636.1, 656.1]),
    heartDisease: yesNo(0, 684.7, [156.5, 717, 737]),
    psychiatricHistory: yesNo(0, 748.7, [156.5, 780.9, 800.9]),
    kidneyLiverLung: yesNo(1, 139.5, [156.5, 172.4, 192.4]),
    seizures: yesNo(1, 203.5, [156.5, 236.4, 256.3]),
    hernia: yesNo(1, 267.5, [156.5, 300.3, 320.3]),
    disability: yesNo(1, 331.5, [156.5, 364.2, 384.2]),
    canWalk1km: yesNo(1, 395.5, [154, 428.1, 448.1]),
    // One ruled line only, so it starts beside the question itself.
    expectations: on(1, onLines([rule(289, 558.6, 470.5), rule(36, 558.6, 490.1)])),
    reliantOn: on(
      1,
      marks({
        ...wordsOnLine(521.6, 533.2, {
          Tea: [36, 52.5],
          Coffee: [61.1, 92.3],
          Smoking: [101, 145],
          Alcohol: [153.7, 190.8],
          Zarda: [199.4, 228.1],
          Drugs: [236.7, 265.7],
          "Paan Masala": [274.3, 335.7],
          Substance: [344.3, 395.7],
          "E-cigarettes": [404.3, 462.6],
          Tobacco: [471.3, 511.7],
          Sugar: [520.4, 548.8],
        }),
        None: word(36, 62.6, 533.8, 545.4),
      }),
    ),

    diet: history(599.3, { Vegetarian: [83.5, 138.8], "Non-vegetarian": [147.9, 227.3], Mixed: [236.4, 267.5] }),
    appetite: history(617.9, { Good: [113.5, 141.5], Bad: [150.6, 171.3], Average: [180.4, 221.5] }),
    bowelMovements: history(636.5, {
      Normal: [164, 202.7],
      Sluggish: [211.7, 255.7],
      Loose: [264.8, 294.2],
      Burning: [303.2, 344.7],
      Mucus: [353.8, 387.7],
      "Blood content": [396.8, 470.4],
      Constipated: [479.5, 542.1],
    }),
    urination: history(655.1, {
      Normal: [184.3, 223],
      Excess: [232.1, 265.6],
      Scanty: [274.6, 309],
      Irregular: [318, 361.4],
      Burning: [370.5, 412],
      "Traces of Blood": [421.1, 498.8],
    }),
    sleep: history(673.7, { Sound: [96.2, 130], Average: [139, 180.2], Disturbed: [189.2, 240.3] }),
    vision: history(692.3, { Clear: [96.8, 123.2], Impaired: [132.2, 179.4] }),
    menstruation: history(710.9, {
      Regular: [138.1, 178.2],
      Irregular: [187.3, 230.7],
      Painful: [239.7, 275.7],
      Scanty: [284.8, 319.1],
      Excessive: [328.2, 375.7],
      Stopped: [384.7, 429.2],
    }),
    walk: history(729.5, { Able: [93.2, 116.9], Difficult: [126, 166.5], Unable: [175.6, 212.8] }),
    allergies: history(748.1, { Food: [113.2, 139.2], Medicine: [148.3, 195.8], "External Allergies": [204.9, 294], None: [303.1, 331] }),
    others: history(766.7, {
      Stress: [102.4, 132.5],
      Anxiety: [141.6, 180],
      "Mood Swings": [189, 258.3],
      Depression: [267.4, 324.7],
      None: [333.8, 361.7],
    }),

    // Printed above the word "Date"; the signature stays empty for ink.
    consentDate: on(2, inBox(rect(52, 757, 130, 771), { align: "center" })),

    clinicalHistory: on(3, full([152.3, 172.3, 192.3, 212.3, 232.2, 252.2, 272.2, 292.2, 312.1, 332.1])),
    vitalsWeight: on(3, vital(79.6, 123)),
    vitalsBp: on(3, vital(166.5, 210)),
    vitalsPulse: on(3, vital(253.4, 296.9)),
    vitalsRr: on(3, vital(340.4, 383.8)),
    vitalsRbs: on(3, vital(427.3, 470.8)),
    vitalsSpo2: on(3, vital(514.3, 557.8)),
    pastHistory: on(3, full([396, 415.9, 435.9])),
    familyHistory: on(3, full([473.9, 493.8])),
    // One ruled line only, so it starts beside the heading.
    gynaecHistory: on(3, onLines([rule(212, 558.6, 515), rule(36, 558.6, 531.8)])),
    presentMedication: on(3, full([569.8, 589.7, 609.7])),
    availableReports: on(3, full([647.7, 667.6, 687.6])),
    investigationsPrescribed: on(3, full([725.6, 745.5])),
    supplementsPrescribed: on(3, full([783.5, 803.5])),

    gpe: on(
      4,
      marks({
        Pallor: checkbox(86.4, 128.9, 12.8),
        Anemia: checkbox(86.4, 154.7, 12.8),
        Clubbing: checkbox(232.8, 154.7, 12.8),
        Oedema: checkbox(376.9, 154.6, 12.8),
        Jaundice: checkbox(86.4, 180.5, 12.8),
        Cyanosis: checkbox(232.8, 180.5, 12.8),
        Lymphadenopathy: checkbox(376.9, 180.4, 12.8),
      }),
    ),
    built: on(4, line(277.4, 503.4, 139.5)),
    painScale: on(4, {
      kind: "scale",
      variant: "only",
      centers: [51.8, 94.6, 137.5, 180.3, 223.1, 265.9, 308.7, 351.45, 394.25, 437, 479.8],
      y: 247,
      // Beside the heading, so the score reads even if the ring is faint.
      value: inBox(rect(190, 210, 300, 223), { size: 9, caption: "Score: " }),
    }),
    musculoskeletal: on(4, full([372.8, 392.7, 412.7, 432.7, 452.7])),
    respiratory: on(4, full([490.6, 510.6, 530.6, 550.5, 570.5])),
    cardiovascular: on(4, full([608.5, 628.4, 648.4, 668.4, 688.4])),
    digestive: on(4, full([726.3, 746.3, 766.3, 786.2, 806.2])),

    nervous: on(5, full([145.4, 165.4, 185.4, 205.4])),
    genitourinary: on(5, full([243.3, 263.3, 283.3, 303.2])),
    endocrine: on(5, full([341.2, 361.2, 381.1, 401.1])),
    dermatological: on(5, full([439.1, 459, 479, 499])),
    wakeUpTime: on(5, line(110.7, 296.6, 548.2)),
    sleepTime: on(5, line(359.7, 558.6, 548.2)),
    teaWater: on(5, line(93.3, 558.6, 568.2)),
    breakfast: on(5, line(87, 558.6, 588.2)),
    lunch: on(5, line(71.4, 558.6, 608.1)),
    eveningSnacks: on(5, line(143.8, 558.6, 628.1)),
    dinner: on(5, line(74.7, 558.6, 648.1)),
    physicalActivity: on(
      5,
      marks(
        wordsOnLine(657.8, 669.6, {
          Walking: [120.7, 160.2],
          Jogging: [168.9, 208.2],
          Swimming: [216.8, 270.7],
          Gym: [279.4, 302.5],
          Yoga: [311.1, 335.2],
          Others: [343.8, 376.6],
          None: [385.3, 411.8],
        }),
      ),
    ),
    activityDuration: on(5, line(479.8, 558.6, 668.1)),
    eatingOut: on(5, line(94.2, 296.6, 688)),
    waterIntake: on(5, line(410.6, 558.6, 688)),
    provisionalDiagnosis: on(5, full([729, 747, 764.9])),
    // Above the printed "Consulting Doctor"; the signature stays empty.
    consultingDoctor: on(5, inBox(rect(36, 779, 250, 793), { size: 9 })),
  },
};
