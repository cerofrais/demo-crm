/** The three one-page consent forms. */
import { checkbox, inBox, on, onLines, rect, rule, rules, type FormLayout, type Placement, type TextSpot } from "./pdf-layout-types";

const UHID = [{ page: 0, box: rect(497, 106.5, 592, 118) }];

/** A cell of the name / gender box, from just after its printed caption. */
const cell = (x0: number, x1: number, y0: number, y1: number) =>
  on(0, inBox(rect(x0, y0 + 1, x1, y1 - 1), { size: 9.5, min: 7, valign: "middle" }));

/** The guest signs and dates by hand; the recorded date sits beside that caption. */
const besideSignatureCaption: Placement = on(0, inBox(rect(201, 785, 270, 798), { size: 9 }));

// ---------------------------------------------------------------------------
// Acupuncture
// ---------------------------------------------------------------------------

/** Tops of the ten printed Yes/No box pairs. */
const PAIR = [282.6, 311.1, 340.1, 368.1, 397.2, 426.6, 454.6, 483.5, 513.2, 542];

const question = (
  row: number,
  extra: { detail?: TextSpot; echo?: { x: number; y: number }; sharesBoxesWith?: string } = {},
): Placement =>
  on(0, { kind: "yesno", yes: checkbox(490.9, PAIR[row], 15.4), no: checkbox(531.5, PAIR[row], 15.4), ...extra });

/** The rest of the line after "please give details :". */
const details = (x0: number, y0: number, y1: number): TextSpot => inBox(rect(x0, y0, 475, y1), { size: 8, min: 6, valign: "middle" });

export const ACUPUNCTURE_CONSENT_LAYOUT: FormLayout = {
  pages: [{ file: "acupuncture-consent.pdf", index: 0 }],
  uhid: UHID,
  fields: {
    // Two rows of the paper hold two questions each but only one pair of boxes,
    // so each of those four answers is also written beside its own question.
    hadBefore: question(0, { echo: { x: 217, y: 287 }, sharesBoxesWith: "hadReaction" }),
    hadReaction: on(0, { kind: "yesno", echo: { x: 202.5, y: 297.8 } }),
    bloodDisorders: question(1, { detail: details(150, 319.3, 332.8) }),
    allergies: question(2, { detail: details(150, 347.8, 361.8) }),
    epilepsy: question(3),
    diabetes: question(4),
    anticoagulants: question(5, { detail: details(262, 436.6, 449.2) }),
    otherCondition: question(6, { detail: details(77, 464.1, 477.5) }),
    pregnant: question(7, { echo: { x: 182, y: 490.3 }, sharesBoxesWith: "tryingToConceive" }),
    tryingToConceive: on(0, { kind: "yesno", echo: { x: 239, y: 501.1 } }),
    eatenRecently: question(8),
    needlePhobia: question(9),
    name: cell(78, 370, 572, 591.3),
    dateOfBirth: cell(448, 555, 572, 591.3),
    gender: cell(85, 370, 591.3, 612.3),
    roomNumber: cell(460, 555, 591.3, 612.3),
    consentDate: besideSignatureCaption,
  },
};

// ---------------------------------------------------------------------------
// Colon hydrotherapy
// ---------------------------------------------------------------------------

export const COLON_HYDROTHERAPY_CONSENT_LAYOUT: FormLayout = {
  pages: [{ file: "colon-hydrotherapy-consent.pdf", index: 0 }],
  uhid: UHID,
  fields: {
    name: cell(78, 370, 147.9, 169.7),
    dateOfBirth: cell(448, 555, 147.9, 169.7),
    gender: cell(85, 370, 169.7, 190.8),
    roomNumber: cell(460, 555, 169.7, 190.8),
    consentDate: besideSignatureCaption,
  },
};

// ---------------------------------------------------------------------------
// Personalized therapy consent
// ---------------------------------------------------------------------------

const line = (x0: number, x1: number, y: number) => on(0, onLines([rule(x0, x1, y)]));

export const THERAPY_CONSENT_LAYOUT: FormLayout = {
  pages: [{ file: "therapy-consent.pdf", index: 0 }],
  uhid: UHID,
  fields: {
    name: line(73.7, 558.6, 170.3),
    dateOfBirth: line(106, 395.5, 192.3),
    gender: line(442.4, 558.6, 192.3),
    dateOfAdmission: line(66.4, 215.7, 214.2),
    dateOfDischarge: line(249.2, 395.5, 214.2),
    occupation: line(464.3, 558.6, 214.2),
    consultingDoctor: line(133.5, 558.6, 239.2),
    chiefComplaint: on(0, onLines(rules(36, 558.6, [291.1, 311.1, 331.1]))),
    therapyNotes: on(0, onLines(rules(36, 558.6, [373, 393, 413, 433]))),
    sessionsSuggested: line(195.3, 296.6, 471.9),
    suggestedDuration: line(86.8, 296.6, 493.9),
    sessionsDone: line(169.6, 296.6, 515.9),
    doneDuration: line(87.3, 296.6, 537.8),
    consentDate: line(66.7, 296.6, 776.7),
  },
};
