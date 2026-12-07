import {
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
  type Mark,
  type Placement,
} from "./pdf-layout-types";

const FILE = "discharge-summary.pdf";

const line = (x0: number, x1: number, y: number) => onLines([rule(x0, x1, y)]);
const full = (ys: number[], size?: number) => onLines(rules(36, 558.6, ys), size ? { size, min: 7 } : {});

/** Diet-chart notes sit on rules only 17pt apart, indented past the colour bar. */
const diet = (ys: number[]): Placement => on(1, onLines(rules(74.9, 558.6, ys), { size: 8.5, min: 7 }));

const DIET_ROW = 11.9;
const dietWords = (...rows: [number, Record<string, readonly [number, number]>][]): Placement =>
  on(1, marks(Object.assign({}, ...rows.map(([top, spans]) => wordsOnLine(top, top + DIET_ROW, spans)))));

/** The posture pages are drawings: the name under each is ringed and ticked. */
const label = (x0: number, x1: number, top: number, bottom = top + 9.5): Mark => ({
  ring: rect(x0, top, x1, bottom),
  tickAt: { x: x0 - 5.2, y: top + (bottom - top) / 2 },
});

/** A posture grid row: [option, x0, x1] for each label printed at `top`. */
const postures = (...rows: [number, [string, number, number][]][]): Placement =>
  on(2, marks(Object.fromEntries(rows.flatMap(([top, cells]) => cells.map(([name, x0, x1]) => [name, label(x0, x1, top + 0.2)])))));

/** An item in the breathing and meditation lists on page 4. */
const listed = (x1: number, top: number, bottom = top + 10.7): Mark => label(160.6, x1, top, bottom);

export const DISCHARGE_SUMMARY_LAYOUT: FormLayout = {
  pages: [0, 1, 2, 3].map((index) => ({ file: FILE, index })),
  uhid: [
    { page: 0, box: rect(485.5, 150, 558.6, 161.5) },
    // Pages 2–4 have no box of their own.
    { page: 1, box: rect(300, 13, 505, 26), caption: "Client ID / Admission No: ", align: "right" },
    { page: 2, box: rect(300, 13, 505, 26), caption: "Client ID / Admission No: ", align: "right" },
    { page: 3, box: rect(380, 107, 585, 118), caption: "Client ID / Admission No: ", align: "right" },
  ],
  guestName: [
    { page: 1, box: rect(36, 13, 295, 26), caption: "Guest: " },
    { page: 2, box: rect(36, 13, 295, 26), caption: "Guest: " },
  ],
  fields: {
    name: on(0, line(70.9, 359.6, 161.9)),
    dateOfAdmission: on(0, line(131.3, 293.6, 181.9)),
    dateOfDeparture: on(0, line(390.2, 558.6, 181.9)),
    totalStay: on(0, line(147.2, 293.6, 201.8)),
    roomNumber: on(0, line(375.2, 558.6, 201.8)),
    symptomsAdmission: on(0, full([243.8, 263.8, 283.7])),
    admissionWeight: on(0, line(78.5, 170.8, 303.7)),
    admissionBp: on(0, line(195.3, 296.6, 303.7)),
    admissionFbs: on(0, line(326.2, 431.5, 303.7)),
    admissionPpbs: on(0, line(468.8, 558.6, 303.7)),
    symptomsDischarge: on(0, full([345.7, 365.6, 385.6])),
    dischargeWeight: on(0, line(78.5, 170.8, 405.6)),
    dischargeBp: on(0, line(195.3, 296.6, 405.6)),
    dischargeFbs: on(0, line(326.2, 431.5, 405.6)),
    dischargePpbs: on(0, line(468.8, 558.6, 405.6)),
    specialSuggestions: on(0, full([447.9, 469.9, 491.9, 513.8, 535.8, 557.8, 579.7, 601.7, 623.7, 645.7, 667.6], 9.5)),
    avoidCompletely: on(
      0,
      marks({
        ...wordsOnLine(692.4, 704, {
          Cigarette: [36, 81],
          "Pan – Masala": [89.8, 152.1],
          Zarda: [160.9, 189.6],
          Drugs: [198.4, 227.3],
          Alcohol: [236.1, 273.2],
          "aerated drinks": [282, 352.1],
          Maida: [360.9, 391.1],
          "White Sugar": [399.9, 460.2],
          "Refined Oils": [469, 528],
        }),
        ...wordsOnLine(704.6, 716.2, {
          "Packaged food": [36, 109.3],
          "Junk and Bakery Items": [118.1, 230],
          Cream: [238.8, 271.6],
          Butter: [280.4, 311.3],
          Cheese: [320.1, 355.9],
        }),
      }),
    ),
    avoidOther: on(0, line(36, 558.6, 736.4)),
    moderateIntake: on(
      0,
      marks({
        ...wordsOnLine(763.4, 775, {
          Tea: [36, 52.5],
          Coffee: [61.3, 92.5],
          "Brown Sugar": [101.3, 164.6],
          Salt: [173.4, 192],
          Jaggery: [200.6, 238.8],
          "Fried Items": [247.6, 302.6],
          "White Rice": [311.4, 364.4],
          Wheat: [373.2, 405.6],
          Ghee: [414.4, 440.3],
        }),
        "Milk and Milk Products": word(36, 148, 778.4, 790),
      }),
    ),
    moderateOther: on(0, line(36, 558.6, 803.3)),

    wakeUpNotes: diet([123, 140]),
    herbalDrinkChoices: dietWords([
      168,
      {
        "Bilva Juice": [75, 126.2],
        "Bhindi Water": [135, 199],
        "Coriander Water": [207.8, 287.5],
        "Warm Lemon Honey Water": [296.3, 428.6],
        "Wheat grass juice": [437.4, 522.9],
      },
    ]),
    herbalDrinkNotes: diet([195.9, 212.9]),
    breakfastChoices: dietWords([
      241,
      {
        Fruits: [75, 101.9],
        Smoothies: [110.7, 163.2],
        Idli: [172, 187.2],
        Dosa: [196, 220.3],
        Poha: [229.1, 254.4],
        Upma: [263.2, 293.8],
        "Quinoa upma": [302.6, 370.7],
        "Steamed Sprouts": [379.5, 464.6],
        Oats: [473.4, 495.7],
        Chilla: [504.5, 532.2],
      },
    ]),
    breakfastNotes: diet([268.8, 285.8, 302.8, 319.8]),
    lunchChoices: dietWords(
      [
        348,
        {
          Juvar: [75, 100.6],
          Bajra: [109.4, 134.3],
          Ragi: [143.1, 165.1],
          Rajagara: [173.9, 216.7],
          Wheat: [225.5, 257.8],
          Roti: [266.6, 286.6],
          "Brown rice": [295.4, 347.9],
          Chilla: [356.7, 384.3],
          Khichdi: [393.1, 431.1],
          Curd: [439.9, 463.9],
          Buttermilk: [472.6, 525.2],
        },
      ],
      [365, { Sambhar: [75, 120.2], Daal: [129, 151.2], Rasam: [160, 193.7], Vegetables: [202.5, 256.4] }],
    ),
    lunchNotes: diet([392.7, 409.6, 426.6, 443.6, 460.6]),
    snackChoices: dietWords([
      489,
      {
        "Green Tea": [75, 123.8],
        "Herbal Tea": [132.6, 184.7],
        Fruits: [193.5, 220.4],
        Juices: [229.2, 258.9],
        Makhana: [267.7, 313.1],
        Mamra: [321.9, 356.6],
        Khakhra: [365.4, 406.3],
      },
    ]),
    snackNotes: diet([516.5, 533.5, 550.5]),
    dinnerChoices: dietWords([
      579,
      {
        Soup: [75, 100.5],
        "Saute Vegetables": [109.3, 194],
        "Millet Khichdi": [202.8, 270.7],
        "Millet Chilla": [279.5, 337.1],
        Roti: [345.9, 365.9],
        Daliya: [374.6, 404.4],
      },
    ]),
    dinnerNotes: diet([606.4, 623.4, 640.4, 657.3]),
    nightDrinkChoices: dietWords([
      686,
      { Ashwagandha: [75, 145.3], "Almond Milk": [154, 217.1], "Triphala Water": [225.9, 296.6], Isabgol: [305.4, 340.7] },
    ]),
    nightDrinkNotes: diet([713.3, 730.3]),
    dietAdditionalNotes: on(1, onLines(rules(36, 558.6, [771.2, 788.2, 805.2]), { size: 8.5, min: 7 })),

    yogaStanding: postures(
      [113.2, [["Ardha Kati Chakrasana", 57.2, 146.8], ["Kati Chakrasana", 200.8, 264], ["Vrukshasana", 338.1, 387.5], ["Tadasana", 476.6, 513.8]]],
      [175.4, [["Ardha Chakrasana", 66.1, 137.9], ["Trikonasana", 209.2, 255.6], ["Parivarta Trikonasana", 321.3, 404.3], ["Parshvakonasana", 461.5, 528.9]]],
      [236.7, [["Padahastasana", 72.3, 131.7], ["VirBhadrasana", 203.9, 260.9]]],
    ),
    yogaSupine: postures(
      [236.7, [["Ardh Matsyasana", 329.3, 396.3], ["Matsyasana", 472.5, 517.9]]],
      [298.9, [["VipritKarini Mudra", 66.4, 137.6], ["Uttanpadasana", 202.2, 262.6], ["Ardh Uttanpadasana", 321.8, 403.8], ["Navasana", 476.5, 513.9]]],
      [357.2, [["AnandaBalasana", 68.9, 135.1], ["PavanMuktasana", 199.1, 265.7], ["Setubandhasana", 329.5, 396.1], ["Supt Udarakarsnasana", 451.2, 539.2]]],
    ),
    yogaProne: postures(
      [418, [["Ardh Salabhasana", 66.3, 137.7], ["Salabhasana", 207.5, 257.3], ["Naukasana", 341.2, 384.4], ["Makarasana", 472, 518.4]]],
      [482.8, [["Bhujangasana", 74, 130], ["Tiryaka Bhujangasana", 189.6, 275.2], ["Sarpasana", 342.5, 383.1], ["Dhanurasana", 469.1, 521.3]]],
    ),
    yogaSitting: postures(
      [547.5, [["Paschimottasana", 68.1, 135.9], ["Vakrasana", 212.6, 252.2], ["NaukaSanchalanasana", 318.3, 407.3], ["ChakkiChalanasana", 456.6, 533.8]]],
      [610.2, [["JanuShirshasana", 69.1, 134.9], ["Ardhamatsendrasana", 190.1, 274.7], ["Shashankasana", 332.5, 393.1], ["Mandukasana", 467.7, 522.7]]],
      [674.3, [["Ushtrasana", 80.2, 123.8], ["Simhasana", 210.7, 254.1], ["Marjariasana", 338, 387.6], ["Malasana", 476.7, 513.7]]],
      [746.1, [["Sukhasana", 80.7, 123.3], ["Ardh Padmasana", 198.3, 266.5], ["Parvatasana", 339, 386.6], ["Bhadrasana", 471.9, 518.5]]],
      [806.9, [["Gaumukhasana", 71, 133], ["Veerasana", 212.5, 252.3], ["Vajrasana", 344.2, 381.4]]],
    ),

    mudras: on(
      3,
      marks({
        "Bhairava-BhairaviMudra": label(37.2, 130, 183.6),
        SambhaviMudra: label(199.4, 263.9, 183.6),
        SanmukhiMudra: label(314.8, 380.5, 183.6),
        MahaBandha: label(463.9, 516.7, 183.6),
        // These three are named inside the drawing of the Maha Bandha.
        Jalandharabandha: label(460.3, 520.4, 130.8, 138.2),
        UddyanaBandha: label(463.4, 517.3, 152.6, 160),
        MoolBandha: label(469.8, 510.8, 161.4, 168.8),
        AdiMudra: label(63.2, 101.6, 232.9),
        ChinMudra: label(60.6, 104.2, 285.1),
        GyanMudra: label(59.8, 105, 342.4),
        HridayaMudra: label(54.8, 110, 406.2),
        PranaMudra: label(58.4, 106.4, 472),
        PrithviMudra: label(57.3, 107.5, 536.7),
        ShunyaMudra: label(55.3, 109.6, 599.4),
        VayuMudra: label(60.5, 104.4, 662.5),
        ShankhMudra: label(54.8, 110.1, 727.3),
        YoniMudra: label(61.3, 103.6, 796.1),
      }),
    ),
    pranayama: on(
      3,
      marks({
        "Abdomen Breathing": listed(251.6, 248.2),
        "Anulom Vilom": listed(224.5, 266),
        Bhastrika: listed(201.6, 283.8),
        Bhramri: listed(196.4, 301.6),
        "Clavicle Breathing": listed(240.3, 319.4),
        ChandraBhedana: listed(238.4, 337.2),
        "Chest Breathing": listed(231.9, 355),
        Sheetali: listed(196.2, 372.8),
        "Nadi Shodhana": listed(229.3, 390.6),
        Shitakari: listed(199, 408.4),
        SuryaBhedana: listed(225.2, 426.2),
        Ujjayi: listed(184.2, 444),
        "KapalBhati (ShuddhiKriya)": listed(225.7, 461.8, 483.3),
      }),
    ),
    meditation: on(
      3,
      marks({
        "Awareness Meditation": listed(258.3, 515.2),
        "Breathing Meditation": listed(255, 533),
        "Music Meditation": listed(236.9, 550.8),
        Savasana: listed(201, 568.6),
        Omkara: listed(195.7, 586.4),
        Trataka: listed(192.3, 604.2),
        YogaNidra: listed(206.2, 622),
      }),
    ),
    namaskar: on(
      3,
      marks({
        "Surya Namaskar": label(374.4, 480.8, 351.6, 364),
        "Chandra Namaskar": label(364.4, 490.9, 663.4, 675.8),
      }),
    ),
    morningWalk: on(3, onLines(rules(160.4, 263.6, [683.6, 697.4, 711.2, 725, 738.7]), { size: 8, min: 6.5 })),
  },
};
