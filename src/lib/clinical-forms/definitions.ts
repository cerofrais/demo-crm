/**
 * What every in-stay clinical form asks — transcribed from Trē's printed forms
 * (blank originals in ./templates, which the PDF download stamps answers onto).
 *
 * This file is the contract between the three things that handle a form: the
 * screen that fills it in, the API that validates it, and the PDF that prints
 * it. All three read the fields from here, so a field cannot exist on screen
 * and be missing from paper.
 *
 * Keys are permanent: they name data already stored (encrypted) in the
 * database. Change a label freely; never rename or reuse a key. Adding a field
 * is safe — old records simply have no answer for it.
 */

export type ClinicalFormType =
  | "guest_admission"
  | "therapy_chart"
  | "daily_follow_up"
  | "discharge_summary"
  | "acupuncture_consent"
  | "colon_hydrotherapy_consent"
  | "physio_assessment"
  | "physio_progression"
  | "therapy_consent";

/**
 * Facts the CRM already holds, offered as the starting value of a NEW form.
 * Only ever a starting value: once saved, the form keeps what it says, so a
 * later change to the guest record does not rewrite a signed document.
 */
export type PrefillKey =
  | "fullName"
  | "dateOfBirth"
  | "age"
  | "gender"
  | "phone"
  | "email"
  | "address"
  | "occupation"
  | "maritalStatus"
  | "bloodGroup"
  | "heightCm"
  | "weightKg"
  | "fatherSpouseName"
  | "emergencyContact"
  | "healthIssues"
  | "medications"
  | "admissionDate"
  | "dischargeDate"
  | "roomNumber"
  | "stayNights"
  | "today";

interface FieldBase {
  key: string;
  label: string;
  prefill?: PrefillKey;
  /** Short guidance shown under the input. Not printed. */
  hint?: string;
}

/** Single-line, multi-line, number, date ("yyyy-mm-dd") or time ("HH:mm"). Stored as a string. */
export interface ScalarField extends FieldBase {
  type: "text" | "textarea" | "number" | "date" | "time";
}

/** Pick one. Stored as the chosen option string, "" when unanswered. */
export interface ChoiceField extends FieldBase {
  type: "choice";
  options: readonly string[];
}

/** Tick any. Stored as an array of option strings. */
export interface MultiField extends FieldBase {
  type: "multi";
  options: readonly string[];
}

/** A Yes/No question. Stored as { answer: "yes" | "no" | "", detail: string }. */
export interface YesNoField extends FieldBase {
  type: "yesno";
  /** Label of the follow-up line; omit when the paper form has none. */
  detailLabel?: string;
}

/** 0–10 pain scale. Stored as "0".."10" or "". */
export interface ScaleField extends FieldBase {
  type: "scale";
}

/** A fixed table. Stored as { [rowKey]: { [columnKey]: string } }. */
export interface TableField extends FieldBase {
  type: "table";
  rows: readonly { key: string; label: string }[];
  columns: readonly { key: string; label: string; options?: readonly string[] }[];
}

/**
 * A list the person adds to — days on a therapy chart, physiotherapy sessions.
 * Stored as an array of objects keyed by the sub-field keys. The PDF repeats
 * the printed sheet as often as it takes to fit them all.
 */
export interface RepeatField extends FieldBase {
  type: "repeat";
  /** "day", "entry", "session" — for the "Add …" button. */
  itemName: string;
  /** How many fit on one printed sheet; omit when the list is not paginated. */
  perSheet?: number;
  fields: readonly SubField[];
}

/** Printed text the guest reads — house rules, consents. Holds no answer. */
export interface StaticField extends FieldBase {
  type: "static";
  body: readonly string[];
}

export type SubField = ScalarField | ChoiceField | MultiField;
export type ClinicalField =
  | SubField
  | YesNoField
  | ScaleField
  | TableField
  | RepeatField
  | StaticField;

export interface ClinicalSection {
  key: string;
  title: string;
  /** "guest" sections are what the guest fills or signs; "doctor" is clinical. */
  audience?: "guest" | "doctor";
  fields: readonly ClinicalField[];
}

export interface ClinicalFormDefinition {
  type: ClinicalFormType;
  title: string;
  /** The number on Trē's own paper form, used to order the list. */
  order: number;
  version: number;
  /** Whether a guest can have more than one. Every type can; this only decides
   *  whether the screen invites a second one or opens the existing one. */
  typicallyMultiple: boolean;
  /** True when the paper form carries a guest signature that has to be signed
   *  on the printout (and the signed copy filed back as an attachment). */
  needsSignature: boolean;
  /** Which sub-key or field dates the entry; falls back to today. */
  dateField?: string;
  sections: readonly ClinicalSection[];
}

// ---------------------------------------------------------------------------
// Shared option lists
// ---------------------------------------------------------------------------

const BODY_PARTS_JOINTS = ["Nk", "Bk", "Shld", "Hips", "Fingers", "Wrist", "Elbows", "Knees", "Ankles", "Feet"] as const;
const BODY_PARTS_LIMBS = ["Abd", "Hips", "Sides", "Back", "Thighs", "Arms", "Calf"] as const;

const text = (key: string, label: string, prefill?: PrefillKey): ScalarField => ({ key, label, type: "text", ...(prefill ? { prefill } : {}) });
const area = (key: string, label: string, prefill?: PrefillKey): ScalarField => ({ key, label, type: "textarea", ...(prefill ? { prefill } : {}) });
const date = (key: string, label: string, prefill?: PrefillKey): ScalarField => ({ key, label, type: "date", ...(prefill ? { prefill } : {}) });
const multi = (key: string, label: string, options: readonly string[]): MultiField => ({ key, label, type: "multi", options });
const choice = (key: string, label: string, options: readonly string[]): ChoiceField => ({ key, label, type: "choice", options });
const ask = (key: string, label: string, detailLabel?: string): YesNoField => ({ key, label, type: "yesno", ...(detailLabel ? { detailLabel } : {}) });

const IF_YES = "If yes, please give details";

// ---------------------------------------------------------------------------
// 02 — Guest Admission Form (6 pages)
// ---------------------------------------------------------------------------

const HOUSE_RULES = [
  "Self-medication is prohibited. In case medication is essential, the same should be declared to the consulting doctor, who will permit you to go ahead with usage under their strict direction. Further, drugs or medicines of any kind in your possession must be disclosed at the time of arrival.",
  "Guests will be prescribed a completely nutritious vegetarian diet after your detailed consultation.",
  "Tea, coffee, sugar and aerated drinks are NOT allowed. Outside food and drinks are also prohibited.",
  "Alcohol, cigarettes, paan, gutka or any other forms of nicotine are prohibited. Since taking such items at Trē is a major policy violation, a guest may be discharged if found using or in possession of the above.",
  "Guests are NOT permitted to go out of the premises without the permission of the CMO.",
  "Kindly do NOT bring valuable ornaments to the property. The management will not be responsible if there is any loss of such valuables.",
  "Use of mobile phones, laptops and other electronic devices are restricted on the campus except inside the guest rooms.",
  "Some treatments will NOT be prescribed during the menstruation period of female guests.",
  "Therapies will be prescribed depending upon your clinical condition and for optimum result. Please do NOT delay or request for rescheduling for that may lead to cancellation of therapy.",
  "Every therapy and diet has its own specific therapeutic benefit. Therefore, personal choice is discouraged.",
  "It should be the endeavor of all to follow the rules and regulations, maintain decorum & preserve the sanctity of Trē.",
] as const;

const ADMISSION_CONSENT = [
  "I solemnly agree and undertake that I shall abide by the rules & regulations of Trē. I opted for this therapy on my own accord with full understanding of all the Naturopathy / Ayurvedic Treatments and the possible healing crisis during the treatments here. In the event of any crisis during my stay here, the management shall not be held responsible and further investigations and treatments at any suitable hospital will be at my cost. I will be honest and transparent about my health conditions and habits with my consulting doctor and all my therapies will be prescribed based on the mentioned clinical conditions for optimum results. Any delay or request for rescheduling from my end may lead to cancellation of therapy sessions.",
  "As per my health condition, any other premium therapies like Hydro colon therapy, personalized yoga, diet consultation or any other personalized therapy, if required, can be prescribed by the doctor on an extra chargeable basis. If I fail to follow the discipline of the Institute, the management can discharge me immediately without any prior notice.",
] as const;

const GUEST_ADMISSION: ClinicalFormDefinition = {
  type: "guest_admission",
  title: "Guest Admission Form",
  order: 2,
  version: 1,
  typicallyMultiple: false,
  needsSignature: true,
  dateField: "dateOfAdmission",
  sections: [
    {
      key: "details",
      title: "Guest details",
      audience: "guest",
      fields: [
        text("name", "Name", "fullName"),
        date("dateOfBirth", "Date of birth", "dateOfBirth"),
        text("fatherSpouseName", "Father / spouse name", "fatherSpouseName"),
        text("age", "Age", "age"),
        text("gender", "Gender", "gender"),
        text("heightCm", "Height (cm)", "heightCm"),
        text("weightKg", "Weight (kg)", "weightKg"),
        text("bloodGroup", "Blood group", "bloodGroup"),
        text("occupation", "Occupation", "occupation"),
        text("maritalStatus", "Marital status", "maritalStatus"),
        text("mobile", "Mobile number", "phone"),
        text("email", "Email", "email"),
        area("address", "Address", "address"),
        text("emergencyContact", "Emergency contact name and number", "emergencyContact"),
        date("dateOfAdmission", "Date of admission", "admissionDate"),
        date("dateOfDischarge", "Date of discharge", "dischargeDate"),
        text("roomNumber", "Room number", "roomNumber"),
        area("healthIssues", "List your health issues", "healthIssues"),
        area("currentMedications", "List your current medications", "medications"),
      ],
    },
    {
      key: "screening",
      title: "Health questions",
      audience: "guest",
      fields: [
        ask("surgery", "1) Have you undergone any surgery in recent years?", IF_YES),
        ask("infectiousSkinDisease", "2) Are you suffering from any infectious disease or skin disease?", IF_YES),
        ask("heartDisease", "3) Are you suffering from any heart disease or have undergone angioplasty/ bypass/ open heart surgery?", IF_YES),
        ask("psychiatricHistory", "4) Do you have any past/present history of psychiatric medication/ intervention?", IF_YES),
        ask("kidneyLiverLung", "5) Are you suffering from any kind of kidney/ liver/ lung disease?", IF_YES),
        ask("seizures", "6) Did you have any episodes of seizure/ epilepsy in the past 5 years?", IF_YES),
        ask("hernia", "7) Do you suffer from any type of hernia?", IF_YES),
        ask("disability", "8) Are you physically or visually disabled in any way?", IF_YES),
        ask("canWalk1km", "9) Can you walk 1 kilometre without support?", "If no, please give details"),
        area("expectations", "10) What are your expectations from Trē Wellness?"),
        multi("reliantOn", "11) Are you reliant on", ["Tea", "Coffee", "Smoking", "Alcohol", "Zarda", "Drugs", "Paan Masala", "Substance", "E-cigarettes", "Tobacco", "Sugar", "None"]),
      ],
    },
    {
      key: "personalHistory",
      title: "Personal history",
      audience: "guest",
      fields: [
        multi("diet", "Diet", ["Vegetarian", "Non-vegetarian", "Mixed"]),
        multi("appetite", "Appetite", ["Good", "Bad", "Average"]),
        multi("bowelMovements", "Bowel movements", ["Normal", "Sluggish", "Loose", "Burning", "Mucus", "Blood content", "Constipated"]),
        multi("urination", "Micturition / urination", ["Normal", "Excess", "Scanty", "Irregular", "Burning", "Traces of Blood"]),
        multi("sleep", "Sleep", ["Sound", "Average", "Disturbed"]),
        multi("vision", "Vision", ["Clear", "Impaired"]),
        multi("menstruation", "Menstruation", ["Regular", "Irregular", "Painful", "Scanty", "Excessive", "Stopped"]),
        multi("walk", "Walk", ["Able", "Difficult", "Unable"]),
        multi("allergies", "Allergies", ["Food", "Medicine", "External Allergies", "None"]),
        multi("others", "Others", ["Stress", "Anxiety", "Mood Swings", "Depression", "None"]),
      ],
    },
    {
      key: "consent",
      title: "House rules and informed consent",
      audience: "guest",
      fields: [
        { key: "houseRules", label: "House rules for Trē Wellness Retreat", type: "static", body: HOUSE_RULES },
        { key: "informedConsent", label: "Informed consent", type: "static", body: ADMISSION_CONSENT },
        date("consentDate", "Date of consent", "today"),
      ],
    },
    {
      key: "clinical",
      title: "For doctor's use only",
      audience: "doctor",
      fields: [
        area("clinicalHistory", "Clinical history"),
        text("vitalsWeight", "Weight"),
        text("vitalsBp", "BP"),
        text("vitalsPulse", "Pulse"),
        text("vitalsRr", "RR"),
        text("vitalsRbs", "RBS"),
        text("vitalsSpo2", "SpO2"),
        area("pastHistory", "Past history"),
        area("familyHistory", "Family history"),
        area("gynaecHistory", "Gynecological / obstetric history"),
        area("presentMedication", "Present medication"),
        area("availableReports", "Available reports"),
        area("investigationsPrescribed", "Investigations prescribed (if needed)"),
        area("supplementsPrescribed", "In-house supplements prescribed"),
      ],
    },
    {
      key: "examination",
      title: "General and systemic examination",
      audience: "doctor",
      fields: [
        multi("gpe", "GPE", ["Pallor", "Anemia", "Clubbing", "Oedema", "Jaundice", "Cyanosis", "Lymphadenopathy"]),
        text("built", "Built"),
        { key: "painScale", label: "Pain management scale", type: "scale" },
        area("musculoskeletal", "Musculoskeletal system"),
        area("respiratory", "Respiratory system"),
        area("cardiovascular", "Cardio vascular system"),
        area("digestive", "Digestive system"),
        area("nervous", "Nervous system"),
        area("genitourinary", "Genitourinary system"),
        area("endocrine", "Endocrine system"),
        area("dermatological", "Dermatological system"),
      ],
    },
    {
      key: "lifestyle",
      title: "Present lifestyle, diet habits and diagnosis",
      audience: "doctor",
      fields: [
        text("wakeUpTime", "Wake up time"),
        text("sleepTime", "Sleep time"),
        text("teaWater", "Tea / water"),
        text("breakfast", "Breakfast"),
        text("lunch", "Lunch"),
        text("eveningSnacks", "Tea / evening snacks"),
        text("dinner", "Dinner"),
        multi("physicalActivity", "Physical activity", ["Walking", "Jogging", "Swimming", "Gym", "Yoga", "Others", "None"]),
        text("activityDuration", "Duration"),
        text("eatingOut", "Eating out"),
        text("waterIntake", "Water intake per day"),
        area("provisionalDiagnosis", "Provisional diagnosis"),
        text("consultingDoctor", "Consulting doctor"),
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 03 — Therapy Chart (4 days to a sheet) and Daily Follow-Up (4 entries)
// ---------------------------------------------------------------------------

const THERAPY_CHART: ClinicalFormDefinition = {
  type: "therapy_chart",
  title: "Therapy Chart",
  order: 3,
  version: 1,
  typicallyMultiple: true,
  needsSignature: false,
  sections: [
    {
      key: "header",
      title: "Therapy chart",
      audience: "doctor",
      fields: [text("guestName", "Guest name", "fullName"), text("consultingDoctor", "Consulting doctor")],
    },
    {
      key: "days",
      title: "Daily therapies",
      audience: "doctor",
      fields: [
        {
          key: "days",
          label: "Days",
          type: "repeat",
          itemName: "day",
          perSheet: 4,
          fields: [
            date("date", "Date", "today"),
            area("specialInstructions", "Special instructions"),
            multi("cleansing", "Cleansing therapy", ["Warm Water Enema", "Coffee Enema", "Neem Enema", "BTM Enema", "Castor Oil Enema", "MPK - ABD/ Eyes"]),
            multi("morning", "Morning therapy", [
              "DD", "TSM", "ABH", "HSM", "DTM", "UDHV", "FVM", "MM", "BBM", "PPS", "CPS", "LDM",
              "C Irrigation", "Pizhichil", "Reflex M", "Scrub M", "S Glow M", "Navara", "Balinese M", "Lomi Lomi M", "Shirodhara", "Thai M", "St Bath", "F Mud Bath",
            ]),
            // "DD" and "F Mud Bath" are printed in both the morning and the noon
            // grid; they are separate boxes because each field is its own list.
            multi("noon", "Noon therapy", [
              "FID", "OZONE", "Thalam", "Nasyam", "FR", "SITZ B", "CO Pk", "DD", "GH Pk / KD Pk", "OGGT Compress", "Sarvanga Lepam",
              "Shiro / Takra", "Karnapuran", "CW / EBW", "Spinal Spray", "H.F & A.B", "Plantain B", "Mustard Pk", "H Foot B",
              "F Mud Bath", "Ice Massage", "HD. NK. SH M", "Min Bath / UWM",
              "Ganji Turmeric Bath", "K Padabhyangam", "Sarvanga Takradhara", "Herbal / Glow face Pk",
            ]),
            multi("cwPack", "C.W Pk / lapet — areas", ["abd", "chest", "thigh", "calf", "knees"]),
            multi("vm", "VM — areas", ["abd", "Hips", "Sides", "Thighs", "Arms", "Calf"]),
            multi("vasti", "Vasti — areas", ["Kati", "Greeva", "Janu", "Uro", "Shiro", "Pristha", "Udara", "Netra"]),
            multi("partialOil", "Partial Oil M — areas", BODY_PARTS_LIMBS),
            multi("partialUdhv", "Partial Udhv / Potli — areas", BODY_PARTS_LIMBS),
            multi("pichu", "Pichu — areas", BODY_PARTS_JOINTS),
            multi("acvPack", "ACV Pk — areas", BODY_PARTS_JOINTS),
            multi("myxil", "Myxil with IR / L. St — areas", BODY_PARTS_JOINTS),
            multi("special", "Special therapy", ["Consultation", "Raaga", "Physio", "Cardio", "Acupuncture", "Yoga Consult", "P Yoga", "LSP / Vaman", "Cupping", "E Healing"]),
          ],
        },
      ],
    },
  ],
};

const DAILY_FOLLOW_UP: ClinicalFormDefinition = {
  type: "daily_follow_up",
  title: "Daily Follow-Up Sheet",
  order: 4,
  version: 1,
  typicallyMultiple: true,
  needsSignature: false,
  sections: [
    {
      key: "entries",
      title: "Daily follow-up",
      audience: "doctor",
      fields: [
        {
          key: "entries",
          label: "Entries",
          type: "repeat",
          itemName: "entry",
          perSheet: 4,
          fields: [
            date("date", "Date", "today"),
            { key: "time", label: "Time", type: "time" },
            text("weight", "Weight"),
            text("bp", "BP"),
            text("pulse", "Pulse"),
            text("bloodSugar", "FBS / PPBS"),
            text("rr", "RR"),
            text("spo2", "SpO2"),
            text("appetite", "Appetite"),
            text("bowels", "Bowels"),
            text("sleep", "Sleep"),
            text("micturition", "Micturition"),
            text("gymWalking", "Gym / walking"),
            text("yogaMeditation", "Yoga / meditation"),
            area("notes", "Notes"),
          ],
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 07 — Discharge Summary (summary, diet chart, yogic practices, mudras)
// ---------------------------------------------------------------------------

const dietSlot = (key: string, label: string, options: readonly string[]): ClinicalField[] => [
  ...(options.length ? [multi(`${key}Choices`, label, options)] : []),
  area(`${key}Notes`, options.length ? `${label} — notes` : label),
];

const DISCHARGE_SUMMARY: ClinicalFormDefinition = {
  type: "discharge_summary",
  title: "Discharge Summary",
  order: 7,
  version: 1,
  typicallyMultiple: false,
  needsSignature: false,
  dateField: "dateOfDeparture",
  sections: [
    {
      key: "summary",
      title: "Discharge summary",
      audience: "doctor",
      fields: [
        text("name", "Name", "fullName"),
        date("dateOfAdmission", "Date of admission", "admissionDate"),
        date("dateOfDeparture", "Date of departure", "dischargeDate"),
        text("totalStay", "Total duration of stay", "stayNights"),
        text("roomNumber", "Room number", "roomNumber"),
        area("symptomsAdmission", "Clinical symptoms at the time of admission"),
        text("admissionWeight", "Admission — weight"),
        text("admissionBp", "Admission — BP"),
        text("admissionFbs", "Admission — FBS"),
        text("admissionPpbs", "Admission — PPBS"),
        area("symptomsDischarge", "Clinical symptoms at the time of discharge"),
        text("dischargeWeight", "Discharge — weight"),
        text("dischargeBp", "Discharge — BP"),
        text("dischargeFbs", "Discharge — FBS"),
        text("dischargePpbs", "Discharge — PPBS"),
        area("specialSuggestions", "Special suggestions"),
        multi("avoidCompletely", "Avoid completely", ["Cigarette", "Pan – Masala", "Zarda", "Drugs", "Alcohol", "aerated drinks", "Maida", "White Sugar", "Refined Oils", "Packaged food", "Junk and Bakery Items", "Cream", "Butter", "Cheese"]),
        text("avoidOther", "Avoid completely — other"),
        multi("moderateIntake", "Moderate intake", ["Tea", "Coffee", "Brown Sugar", "Salt", "Jaggery", "Fried Items", "White Rice", "Wheat", "Ghee", "Milk and Milk Products"]),
        text("moderateOther", "Moderate intake — other"),
      ],
    },
    {
      key: "dietChart",
      title: "Diet chart",
      audience: "doctor",
      fields: [
        ...dietSlot("wakeUp", "6:00 am — Wake up (2–3 glasses of warm water followed by 45 min of physical activity)", []),
        ...dietSlot("herbalDrink", "6:30 am — Herbal drink", ["Bilva Juice", "Bhindi Water", "Coriander Water", "Warm Lemon Honey Water", "Wheat grass juice"]),
        ...dietSlot("breakfast", "8:30 am — Breakfast", ["Fruits", "Smoothies", "Idli", "Dosa", "Poha", "Upma", "Quinoa upma", "Steamed Sprouts", "Oats", "Chilla"]),
        ...dietSlot("lunch", "12:30 pm — Lunch", ["Juvar", "Bajra", "Ragi", "Rajagara", "Wheat", "Roti", "Brown rice", "Chilla", "Khichdi", "Curd", "Buttermilk", "Sambhar", "Daal", "Rasam", "Vegetables"]),
        ...dietSlot("snack", "4:00 pm — Post lunch snack", ["Green Tea", "Herbal Tea", "Fruits", "Juices", "Makhana", "Mamra", "Khakhra"]),
        ...dietSlot("dinner", "7:00 pm — Dinner", ["Soup", "Saute Vegetables", "Millet Khichdi", "Millet Chilla", "Roti", "Daliya"]),
        ...dietSlot("nightDrink", "9:00 pm — Night drink", ["Ashwagandha", "Almond Milk", "Triphala Water", "Isabgol"]),
        area("dietAdditionalNotes", "Additional notes"),
      ],
    },
    {
      key: "yoga",
      title: "Daily yogic practices",
      audience: "doctor",
      fields: [
        multi("yogaStanding", "Standing", ["Ardha Kati Chakrasana", "Kati Chakrasana", "Vrukshasana", "Tadasana", "Ardha Chakrasana", "Trikonasana", "Parivarta Trikonasana", "Parshvakonasana", "Padahastasana", "VirBhadrasana"]),
        multi("yogaSupine", "Supine", ["Ardh Matsyasana", "Matsyasana", "VipritKarini Mudra", "Uttanpadasana", "Ardh Uttanpadasana", "Navasana", "AnandaBalasana", "PavanMuktasana", "Setubandhasana", "Supt Udarakarsnasana"]),
        multi("yogaProne", "Prone", ["Ardh Salabhasana", "Salabhasana", "Naukasana", "Makarasana", "Bhujangasana", "Tiryaka Bhujangasana", "Sarpasana", "Dhanurasana"]),
        multi("yogaSitting", "Sitting", ["Paschimottasana", "Vakrasana", "NaukaSanchalanasana", "ChakkiChalanasana", "JanuShirshasana", "Ardhamatsendrasana", "Shashankasana", "Mandukasana", "Ushtrasana", "Simhasana", "Marjariasana", "Malasana", "Sukhasana", "Ardh Padmasana", "Parvatasana", "Bhadrasana", "Gaumukhasana", "Veerasana", "Vajrasana"]),
      ],
    },
    {
      key: "mudras",
      title: "Mudras, breathing and meditation",
      audience: "doctor",
      fields: [
        multi("mudras", "Mudras and bandhas", ["Bhairava-BhairaviMudra", "SambhaviMudra", "SanmukhiMudra", "MahaBandha", "Jalandharabandha", "UddyanaBandha", "MoolBandha", "AdiMudra", "ChinMudra", "GyanMudra", "HridayaMudra", "PranaMudra", "PrithviMudra", "ShunyaMudra", "VayuMudra", "ShankhMudra", "YoniMudra"]),
        multi("pranayama", "Breathing and pranayama", ["Abdomen Breathing", "Anulom Vilom", "Bhastrika", "Bhramri", "Clavicle Breathing", "ChandraBhedana", "Chest Breathing", "Sheetali", "Nadi Shodhana", "Shitakari", "SuryaBhedana", "Ujjayi", "KapalBhati (ShuddhiKriya)"]),
        multi("meditation", "Meditation", ["Awareness Meditation", "Breathing Meditation", "Music Meditation", "Savasana", "Omkara", "Trataka", "YogaNidra"]),
        multi("namaskar", "Namaskar", ["Surya Namaskar", "Chandra Namaskar"]),
        area("morningWalk", "Morning walk"),
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 08 — Acupuncture disclaimer
// ---------------------------------------------------------------------------

const ACUPUNCTURE_CONSENT: ClinicalFormDefinition = {
  type: "acupuncture_consent",
  title: "Acupuncture Disclaimer",
  order: 8,
  version: 1,
  typicallyMultiple: false,
  needsSignature: true,
  dateField: "consentDate",
  sections: [
    {
      key: "about",
      title: "About acupuncture",
      audience: "guest",
      fields: [
        {
          key: "about",
          label: "Acupuncture disclaimer",
          type: "static",
          body: [
            "Acupuncture involves the insertion of fine, sterile needles into specific points on the body to manipulate the flow of energy. Individuals react to Acupuncture in varying ways, depending upon whether they are strong reactors or not. In general Acupuncture may make patients feel slightly drowsy/relaxed. This can occur during the session for the strong reactors, or later the same day. Some people may not experience it at all. Many patients can get the results for their conditions on the same day or later depending upon the severity of the health concern.",
            "As Acupuncture will promote chemical effects on the body it is important that you let your doctor know if you have any of the following:",
          ],
        },
      ],
    },
    {
      key: "questions",
      title: "Questions",
      audience: "guest",
      fields: [
        ask("hadBefore", "Have you had any Acupuncture before?"),
        ask("hadReaction", "If so, did you have any reaction to it?"),
        ask("bloodDisorders", "Do you have any history of blood disorders (Hepatitis / Hemophilia / Blood clotting disorders)?", "If so, please give details"),
        ask("allergies", "Do you have any allergies or sensitivities, or specific metal allergies?", "If so, please give details"),
        ask("epilepsy", "Have you ever suffered from fits/epilepsy? If so, are these controlled on medication?"),
        ask("diabetes", "Do you have Diabetes? If so, is it controlled on medication?"),
        ask("anticoagulants", "Are you taking any other medication such as heparin or other anticoagulants?", "If so, please give more details on your conditions and drugs taken"),
        ask("otherCondition", "Is there any other medical condition of which the therapist should be aware?", "If so, please give details"),
        ask("pregnant", "(Ladies only) Are you pregnant?"),
        ask("tryingToConceive", "Are you actively trying to become pregnant?"),
        ask("eatenRecently", "Have you eaten in the last couple of hours?"),
        ask("needlePhobia", "Do you have any phobia of needles?"),
      ],
    },
    {
      key: "signing",
      title: "Disclaimer and signature",
      audience: "guest",
      fields: [
        text("name", "Name", "fullName"),
        date("dateOfBirth", "Date of birth", "dateOfBirth"),
        text("gender", "Gender", "gender"),
        text("roomNumber", "Room number", "roomNumber"),
        {
          key: "disclaimer",
          label: "Disclaimer",
          type: "static",
          body: [
            "I affirm that I have been explained the indications, contra-indications and possible complications of Acupuncture therapy by the Doctor verbally and I am aware that the treatment is undertaken at my own risk. I have explained all my medical conditions to the Doctor in detail. I hereby absolutely and irrevocably release Trē, its employees, representatives, agents or assignees from any claim, legal or otherwise, from accidents, injuries or outcomes that may occur as a result of Acupuncture therapy.",
          ],
        },
        date("consentDate", "Date", "today"),
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 09 — Colon hydrotherapy disclaimer
// ---------------------------------------------------------------------------

const COLON_HYDROTHERAPY_CONSENT: ClinicalFormDefinition = {
  type: "colon_hydrotherapy_consent",
  title: "Colon Hydrotherapy Disclaimer",
  order: 9,
  version: 1,
  typicallyMultiple: false,
  needsSignature: true,
  dateField: "consentDate",
  sections: [
    {
      key: "signing",
      title: "Guest details",
      audience: "guest",
      fields: [
        text("name", "Name", "fullName"),
        date("dateOfBirth", "Date of birth", "dateOfBirth"),
        text("gender", "Gender", "gender"),
        text("roomNumber", "Room number", "roomNumber"),
      ],
    },
    {
      key: "disclaimer",
      title: "Precautions, care and disclaimer",
      audience: "guest",
      fields: [
        {
          key: "guidance",
          label: "Colon hydrotherapy disclaimer",
          type: "static",
          body: [
            "Precaution - Colon Hydrotherapy should be done only upon doctor’s prescription. Please speak to your consulting doctor if you have a medical condition. It is not recommended during pregnancy AND / OR on the day of your check out. You need to be detoxed before colon hydrotherapy. The meal just before the treatment should be light and there should be a gap of at least 1-2hrs before the treatment. During the treatment do try to take in as much water as you can until you feel a certain fullness, and once you feel full you should evacuate without much effort. Continue this process till the treatment is complete.",
            "Post treatment care - You will be provided buttermilk right after the colon wash as this helps in resetting and replenishing your gut. Please drink the same sip by sip to avoid bloating.",
            "If you experience any muscle cramps AND / OR an incomplete evacuation of water, take complete rest. Do not take any heavy treatments after hydro colon therapy.",
            "Dietary recommendations after colon hydrotherapy - Drink plenty of liquids (water, juices and herbal teas). Have a very light meal after the colon treatment, something like a Khichdi, curd rice, healthy vegetarian soup or boiled vegetables. Avoid eating raw vegetables straight after the colon hydrotherapy treatment. Steamed vegetables and raw fruit should be chewed thoroughly.",
            "From the next day onwards, take a fibre rich diet with lots of fruits, salads, whole grains and pulses to soften your stools and encourage normal bowel movements. Avoid the intake of meat, alcohol, caffeine and sugar for a couple of days post this treatment.",
            "What to expect after the colon hydrotherapy/ healing crisis - In a few cases one might feel fatigue, tiredness, sleepiness, diarrhea, nausea or vomiting, bloating, abdominal pain or cramps. A normal bowel movement may occur only 3 to 4 days after the procedure. These are all a part of the natural healing crisis and can be managed easily. Please discuss these with the doctors for more recommendations to manage these naturally.",
            "I affirm that I have been explained the indications, contra indications and possible complications of colon hydrotherapy by the doctor and I am aware that the treatments are undertaken at my own risk. I have informed the doctor of all my medical conditions in detail. I hereby absolutely and irrevocably release trē employees, representatives, agents or assignees from any claim, legal or otherwise, from accidents, injuries or outcomes that may occur as a result of colon hydrotherapy.",
          ],
        },
        date("consentDate", "Date", "today"),
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 10 — Physiotherapy and postural assessment
// ---------------------------------------------------------------------------

const REFLEX_OPTIONS = ["+", "-", "Normal"] as const;

const PHYSIO_ASSESSMENT: ClinicalFormDefinition = {
  type: "physio_assessment",
  title: "Physiotherapy and Postural Assessment",
  order: 10,
  version: 1,
  typicallyMultiple: true,
  needsSignature: false,
  dateField: "assessmentDate",
  sections: [
    {
      key: "details",
      title: "Guest and history",
      audience: "doctor",
      fields: [
        // Not printed on the paper form; dates the record so repeat assessments sort.
        date("assessmentDate", "Assessment date", "today"),
        text("name", "Name", "fullName"),
        date("dateOfAdmission", "Date of admission", "admissionDate"),
        date("dateOfDischarge", "Date of discharge", "dischargeDate"),
        text("gender", "Gender", "gender"),
        text("age", "Age", "age"),
        text("occupation", "Occupation", "occupation"),
        text("consultingDoctor", "Consulting doctor"),
        area("diagnosis", "Diagnosis"),
        area("chiefComplaint", "Chief complaint"),
        area("orthoHistory", "Ortho history"),
        area("surgicalHistory", "Surgical history"),
      ],
    },
    {
      key: "pain",
      title: "Pain assessment",
      audience: "doctor",
      fields: [
        area("painSide", "Side"),
        area("painSite", "Site"),
        area("painOnset", "Onset"),
        area("painDuration", "Duration"),
        area("painType", "Type"),
        { key: "painPre", label: "Intensity of pain — pre-treatment", type: "scale" },
        { key: "painPost", label: "Intensity of pain — post-treatment", type: "scale" },
        area("aggravatingFactors", "Aggravating factors"),
        area("relievingFactors", "Relieving factors"),
      ],
    },
    {
      key: "objective",
      title: "Objective assessment",
      audience: "doctor",
      fields: [
        multi("built", "Built", ["Ectomorphic", "Mesomorphic", "Endomorphic"]),
        text("gait", "Gait"),
        text("deformities", "Deformities"),
        text("scar", "Scar"),
        area("limbLength", "Limb length measurement"),
        text("tenderness", "Tenderness"),
        text("temperature", "Temperature"),
        text("swelling", "Swelling"),
        {
          key: "posture",
          label: "Posture",
          type: "table",
          rows: [{ key: "anterior", label: "Anterior" }, { key: "posterior", label: "Posterior" }, { key: "lateral", label: "Lateral" }],
          columns: [{ key: "sitting", label: "Sitting" }, { key: "standing", label: "Standing" }],
        },
      ],
    },
    {
      key: "examination",
      title: "Examination",
      audience: "doctor",
      fields: [
        {
          key: "motor",
          label: "Motor examination",
          type: "repeat",
          itemName: "row",
          perSheet: 3,
          fields: [text("muscleTesting", "Manual muscle testing"), text("rangeOfMotion", "Range of motion")],
        },
        {
          key: "sensory",
          label: "Sensory examination",
          type: "table",
          rows: [{ key: "superficial", label: "Superficial" }, { key: "deep", label: "Deep" }],
          columns: [{ key: "right", label: "Right" }, { key: "left", label: "Left" }, { key: "specification", label: "Specification" }],
        },
        {
          key: "reflexes",
          label: "Reflexes",
          type: "table",
          rows: [{ key: "btr", label: "BTR" }, { key: "ttr", label: "TTR" }, { key: "ktr", label: "KTR" }, { key: "atr", label: "ATR" }],
          columns: [
            { key: "right", label: "R", options: REFLEX_OPTIONS },
            { key: "left", label: "L", options: REFLEX_OPTIONS },
            { key: "comments", label: "Comments" },
          ],
        },
        text("babinski", "Babinski sign"),
        {
          key: "balance",
          label: "Balance",
          type: "table",
          rows: [{ key: "row1", label: "1" }, { key: "row2", label: "2" }],
          columns: [{ key: "dynamic", label: "Dynamic" }, { key: "static", label: "Static" }],
        },
        area("coordination", "Co-ordination"),
        area("investigationReports", "Investigation reports"),
        area("specialTest", "Special test"),
        area("finalDiagnosis", "Diagnosis (after examination)"),
      ],
    },
    {
      key: "plan",
      title: "Treatment plan",
      audience: "doctor",
      fields: [
        {
          key: "electrotherapy",
          label: "Electro therapy",
          type: "table",
          rows: [
            { key: "tens", label: "TENS" }, { key: "ift", label: "IFT" }, { key: "us", label: "US" }, { key: "swd", label: "SWD" },
            { key: "irr", label: "IRR" }, { key: "es", label: "ES" }, { key: "pwb", label: "PWB" },
          ],
          columns: [{ key: "details", label: "Details" }],
        },
        {
          key: "traction",
          label: "Mechanical traction",
          type: "table",
          rows: [{ key: "cervical", label: "Cervical" }, { key: "lumbar", label: "Lumbar" }],
          columns: [{ key: "details", label: "Details" }],
        },
        area("exercisePlan", "Exercise plan"),
        area("manualTechniques", "Manual techniques"),
        area("homeAdvice", "Home advice"),
        text("doctorName", "Name of the doctor"),
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 11 — Physiotherapy progression sheet (10 sessions to a sheet)
// ---------------------------------------------------------------------------

const PHYSIO_PROGRESSION: ClinicalFormDefinition = {
  type: "physio_progression",
  title: "Physiotherapy Progression Sheet",
  order: 11,
  version: 1,
  typicallyMultiple: true,
  needsSignature: false,
  sections: [
    {
      key: "header",
      title: "Physiotherapy progression",
      audience: "doctor",
      fields: [text("name", "Name", "fullName"), text("consultingDoctor", "Consulting doctor")],
    },
    {
      key: "sessions",
      title: "Sessions",
      audience: "doctor",
      fields: [
        {
          key: "sessions",
          label: "Sessions",
          type: "repeat",
          itemName: "session",
          perSheet: 10,
          fields: [
            text("sessionName", "Name of session"),
            date("date", "Date", "today"),
            { key: "time", label: "Time", type: "time" },
            area("treatment", "Treatment given and duration"),
            area("comments", "Physiotherapist comments"),
            text("physiotherapist", "Physiotherapist name"),
          ],
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 12 — Personalized therapy consent
// ---------------------------------------------------------------------------

const THERAPY_CONSENT: ClinicalFormDefinition = {
  type: "therapy_consent",
  title: "Personalized Therapy Consent Form",
  order: 12,
  version: 1,
  typicallyMultiple: true,
  needsSignature: true,
  dateField: "consentDate",
  sections: [
    {
      key: "details",
      title: "Guest details",
      audience: "guest",
      fields: [
        text("name", "Name", "fullName"),
        date("dateOfBirth", "Date of birth", "dateOfBirth"),
        text("gender", "Gender", "gender"),
        date("dateOfAdmission", "DOA", "admissionDate"),
        date("dateOfDischarge", "DOD", "dischargeDate"),
        text("occupation", "Occupation", "occupation"),
        text("consultingDoctor", "Consulting doctor"),
      ],
    },
    {
      key: "therapy",
      title: "Therapy",
      audience: "doctor",
      fields: [
        area("chiefComplaint", "Chief complaint"),
        area("therapyNotes", "Yoga / Meditation / Reiki / CL Hypnosis / PLR / ICH / NLP"),
        text("sessionsSuggested", "Number of sessions suggested"),
        text("suggestedDuration", "Duration (suggested)"),
        text("sessionsDone", "Number of sessions done"),
        text("doneDuration", "Duration (done)"),
      ],
    },
    {
      key: "consent",
      title: "Informed consent",
      audience: "guest",
      fields: [
        {
          key: "informedConsent",
          label: "Informed consent",
          type: "static",
          body: ["I solemnly agree and undertake that as per my health conditions, personalized yoga, diet consultation or any other personalized therapy, if required, can be prescribed by the doctor on an extra chargeable basis. Any delay or request for rescheduling at my end may lead to cancellation of therapy sessions."],
        },
        date("consentDate", "Date", "today"),
      ],
    },
  ],
};

export const CLINICAL_FORMS: readonly ClinicalFormDefinition[] = [
  GUEST_ADMISSION,
  THERAPY_CHART,
  DAILY_FOLLOW_UP,
  DISCHARGE_SUMMARY,
  ACUPUNCTURE_CONSENT,
  COLON_HYDROTHERAPY_CONSENT,
  PHYSIO_ASSESSMENT,
  PHYSIO_PROGRESSION,
  THERAPY_CONSENT,
];

export function clinicalFormDefinition(type: string): ClinicalFormDefinition | null {
  return CLINICAL_FORMS.find((f) => f.type === type) ?? null;
}

export function isClinicalFormType(type: string): type is ClinicalFormType {
  return clinicalFormDefinition(type) !== null;
}

/** Every field of a form that can hold an answer (static text cannot). */
export function answerFields(def: ClinicalFormDefinition): Exclude<ClinicalField, StaticField>[] {
  return def.sections.flatMap((s) => s.fields).filter((f): f is Exclude<ClinicalField, StaticField> => f.type !== "static");
}

// ---------------------------------------------------------------------------
// Answer shapes
// ---------------------------------------------------------------------------

export interface YesNoAnswer {
  answer: "yes" | "no" | "";
  detail: string;
}
export type TableAnswer = Record<string, Record<string, string>>;
export type RepeatItem = Record<string, string | string[]>;
export type ClinicalAnswer = string | string[] | YesNoAnswer | TableAnswer | RepeatItem[];
/** A form's answers, keyed by field key. A missing key means unanswered. */
export type ClinicalAnswers = Record<string, ClinicalAnswer>;

/**
 * The header facts a printed form shows that are not answers: who it belongs
 * to, and the guest's UHID in the "Client ID / Admission No" box.
 */
export interface ClinicalPrintContext {
  guestName: string;
  uhid: string | null;
}
