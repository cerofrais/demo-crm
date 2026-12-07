/**
 * Invented answers that fill every field of a form — for the PDF tests and for
 * eyeballing the printed output (scripts/render-clinical-form-samples.ts).
 * Nothing here is about a real person. Not used by the application.
 */
import {
  answerFields,
  clinicalFormDefinition,
  type ClinicalAnswers,
  type ClinicalFormType,
  type ClinicalPrintContext,
  type SubField,
} from "./definitions";

export const SAMPLE_CONTEXT: ClinicalPrintContext = { guestName: "Anaya Sample-Rao", uhid: "TREH-20261201000042" };

/** How many items to put in each list, enough to spill onto further sheets. */
const REPEAT_COUNTS: Record<string, number> = { days: 11, entries: 6, sessions: 23, motor: 7 };

const TEXTS: Record<string, string> = {
  name: "Anaya Sample-Rao",
  guestName: "Anaya Sample-Rao",
  fatherSpouseName: "K. Venkatesh Sample",
  age: "46",
  gender: "Female",
  heightCm: "162",
  weightKg: "74.5",
  bloodGroup: "O +ve",
  occupation: "Architect",
  maritalStatus: "Married",
  mobile: "+91 90000 00000",
  phone: "+91 90000 00000",
  email: "anaya.sample@example.com",
  address: "Flat 402, Lotus Residency, 3rd Cross Road, Banjara Hills, Hyderabad, Telangana 500034",
  emergencyContact: "K. Venkatesh Sample (spouse) +91 90000 11111",
  roomNumber: "C-204",
  healthIssues:
    "Type 2 diabetes since 2019\nHypertension, borderline\nLower back pain radiating to the left leg\nDisturbed sleep and acidity after dinner\nFrequent migraine before the monsoon",
  currentMedications: "Metformin 500 mg twice daily\nTelmisartan 40 mg once daily\nVitamin D3 60,000 IU weekly\nPantoprazole 40 mg as needed",
  expectations: "Reduce weight by 5 kg, sleep through the night, and learn a routine of yoga and breathing that I can keep up at home.",
  consultingDoctor: "Dr. Meera Example",
  doctorName: "Dr. Meera Example",
  clinicalHistory:
    "Guest reports intermittent lower back pain for about two years, worse after long sitting and relieved by rest. Weight gain of 6 kg over the last year. Sleep is broken, waking around 3 am. Appetite is good; bowels sluggish on most days.\nNo history of trauma. Family history of diabetes. Current sugars reported as fasting 132 mg/dL and post-prandial 188 mg/dL.",
  vitalsWeight: "74.5 kg",
  vitalsBp: "132/86",
  vitalsPulse: "78/min",
  vitalsRr: "16/min",
  vitalsRbs: "142",
  vitalsSpo2: "98%",
  built: "Mesomorphic, well nourished",
  wakeUpTime: "6:15 am",
  sleepTime: "11:45 pm",
  teaWater: "Two cups of tea with sugar, about 1 litre water by noon",
  breakfast: "Idli or poha around 9 am",
  lunch: "Rice, dal, one vegetable, curd",
  eveningSnacks: "Coffee and biscuits at 5 pm",
  dinner: "Two rotis with sabzi around 9.30 pm",
  activityDuration: "30 min",
  eatingOut: "Twice a week",
  waterIntake: "About 2 litres",
  totalStay: "10 nights",
  admissionWeight: "74.5 kg",
  admissionBp: "132/86",
  admissionFbs: "132 mg/dL",
  admissionPpbs: "188 mg/dL",
  dischargeWeight: "71.8 kg",
  dischargeBp: "122/80",
  dischargeFbs: "108 mg/dL",
  dischargePpbs: "146 mg/dL",
  avoidOther: "Pickles, papad and deep-fried farsan",
  moderateOther: "Paneer, twice a week at most",
  morningWalk: "40 minutes brisk, before sunrise, on level ground",
  gait: "Antalgic, mild left-side limp",
  deformities: "None observed",
  scar: "Old appendectomy scar, right iliac fossa",
  limbLength: "Right 84 cm, left 83.5 cm (ASIS to medial malleolus); no functional discrepancy on standing",
  tenderness: "Grade 2 over L4–L5 paraspinals",
  temperature: "Normal, no local warmth",
  swelling: "Absent",
  babinski: "Negative bilaterally (flexor response)",
  sessionsSuggested: "6",
  suggestedDuration: "45 minutes each, over 2 weeks",
  sessionsDone: "5",
  doneDuration: "3 hours 45 minutes in total",
  weight: "74.2 kg",
  bp: "128/84",
  pulse: "76",
  bloodSugar: "118 / 164",
  rr: "16",
  spo2: "98%",
  appetite: "Good",
  bowels: "Regular, once",
  sleep: "6 h, woke once",
  micturition: "Normal",
  gymWalking: "Walked 30 min",
  yogaMeditation: "Morning yoga, YogaNidra",
  sessionName: "Lumbar mobility",
  physiotherapist: "R. Kumar (PT)",
  muscleTesting: "Hip flexors 4/5, extensors 4/5",
  rangeOfMotion: "Lumbar flexion 0–60°, extension 0–15°",
};

const SENTENCES = [
  "Mild stiffness in the morning, settles with gentle movement.",
  "No fresh complaints; tolerating therapies well.",
  "Advised warm water through the day and a light dinner before 7.30 pm.",
  "Review again after three sessions and adjust the plan if pain persists.",
];

const sentence = (seed: number, count = 1) =>
  Array.from({ length: count }, (_, i) => SENTENCES[(seed + i) % SENTENCES.length]).join(" ");

const day = (offset: number) => new Date(Date.UTC(2026, 11, 1 + offset)).toISOString().slice(0, 10);

const DATES: Record<string, string> = {
  dateOfBirth: "1980-03-14",
  dateOfAdmission: "2026-12-01",
  dateOfDischarge: "2026-12-11",
  dateOfDeparture: "2026-12-11",
  consentDate: "2026-12-01",
  assessmentDate: "2026-12-02",
};

function subValue(sub: SubField, i: number): string | string[] {
  switch (sub.type) {
    case "date":
      return day(i);
    case "time":
      return `${String(7 + (i % 11)).padStart(2, "0")}:30`;
    case "multi":
      // The first item takes every box, so each mark's position can be seen.
      return i === 0 ? [...sub.options] : sub.options.filter((_, k) => (k + i) % 5 === 0);
    case "choice":
      return sub.options[i % sub.options.length];
    case "textarea":
      return sub.key === "specialInstructions" ? `Day ${i + 1}: light diet, avoid oil therapies after lunch` : sentence(i, 1);
    default:
      return TEXTS[sub.key] ?? `${sub.label} ${i + 1}`;
  }
}

export function fullSample(type: ClinicalFormType): ClinicalAnswers {
  const def = clinicalFormDefinition(type)!;
  const out: ClinicalAnswers = {};
  answerFields(def).forEach((field, n) => {
    switch (field.type) {
      case "date":
        out[field.key] = DATES[field.key] ?? day(0);
        break;
      case "time":
        out[field.key] = "07:30";
        break;
      case "text":
      case "number":
      case "textarea":
        out[field.key] = TEXTS[field.key] ?? sentence(n, 2);
        break;
      case "choice":
        out[field.key] = field.options[0];
        break;
      case "multi":
        out[field.key] = [...field.options];
        break;
      case "yesno": {
        const answer = n % 3 === 1 ? "no" : "yes";
        out[field.key] = {
          answer,
          detail: field.detailLabel ? "Laparoscopic procedure in 2021, recovered fully; no restriction since then." : "",
        };
        break;
      }
      case "scale":
        out[field.key] = field.key === "painPost" ? "3" : "7";
        break;
      case "table":
        out[field.key] = Object.fromEntries(
          field.rows.map((row, r) => [
            row.key,
            Object.fromEntries(
              field.columns.map((column, c) => [
                column.key,
                column.options ? column.options[(r + c) % column.options.length] : cellText(field.key, row.label, column.label),
              ]),
            ),
          ]),
        );
        break;
      case "repeat":
        out[field.key] = Array.from({ length: REPEAT_COUNTS[field.key] ?? 3 }, (_, i) =>
          Object.fromEntries(field.fields.map((sub) => [sub.key, subValue(sub, i)])),
        );
        break;
    }
  });
  return out;
}

function cellText(field: string, row: string, column: string): string {
  if (field === "electrotherapy") return `${row}: 15 min, lumbar`;
  if (field === "traction") return `${row} intermittent, 12 kg, 10 minutes, supine`;
  return `${column} ${row.toLowerCase()}: normal`;
}

/** A form someone has only started: most things blank, a few filled. */
export function partialSample(type: ClinicalFormType): ClinicalAnswers {
  const def = clinicalFormDefinition(type)!;
  const full = fullSample(type);
  const out: ClinicalAnswers = {};
  answerFields(def).forEach((field, n) => {
    if (field.type === "repeat") out[field.key] = (full[field.key] as Record<string, string>[]).slice(1, 3);
    else if (n % 4 === 0) out[field.key] = full[field.key];
    else if (field.type === "multi") out[field.key] = field.options.filter((_, i) => i === 1);
    else if (field.type === "yesno") out[field.key] = { answer: "", detail: "" };
    else out[field.key] = "";
  });
  return out;
}

/** Everything that makes PDF text hard: long runs, other scripts, symbols. */
export const AWKWARD_TEXT =
  "Trē ₹12,500 — “smart quotes” ‘single’ ≥ 140 ≤ 90 → ↑BP ✓ 😀👨\u200d👩\u200d👧 中文 தமிழ் नमस्ते, पीठ में दर्द है। క్షమించండి, నడుము నొప్పి ఎక్కువగా ఉంది. Naïve façade Ǧ ṣ\u0000\u0007\ttab\r\nnew line " +
  "Pneumonoultramicroscopicsilicovolcanoconiosis".repeat(4);

export const LONG_TEXT = Array.from(
  { length: 40 },
  (_, i) => `(${i + 1}) ${SENTENCES[i % SENTENCES.length]}`,
).join(" ");

/** Every text answer replaced by `value`, for stress tests. */
export function stressSample(type: ClinicalFormType, value: string): ClinicalAnswers {
  const def = clinicalFormDefinition(type)!;
  const out = fullSample(type);
  for (const field of answerFields(def)) {
    if (field.type === "text" || field.type === "textarea" || field.type === "number" || field.type === "date") out[field.key] = value;
    else if (field.type === "yesno") out[field.key] = { answer: "yes", detail: value };
    else if (field.type === "table") {
      out[field.key] = Object.fromEntries(
        field.rows.map((r) => [r.key, Object.fromEntries(field.columns.map((c) => [c.key, c.options ? c.options[0] : value]))]),
      );
    } else if (field.type === "repeat") {
      out[field.key] = Array.from({ length: 2 }, () =>
        Object.fromEntries(field.fields.map((s) => [s.key, "options" in s ? [...s.options] : value])),
      );
    }
  }
  return out;
}
