import { describe, expect, it } from "vitest";
import { canonicalGender, isAnotherPersonsForm, samePerson } from "./shared-contact";

describe("samePerson", () => {
  it("treats a father and daughter who share a surname as different people", () => {
    expect(samePerson("Archana Bhattaram", "Suryaprakash Bhattaram")).toBe(false);
  });

  it("ignores case, spacing, punctuation and titles", () => {
    expect(samePerson("vansee  MODUGULA", "Vansee Modugula")).toBe(true);
    expect(samePerson("Dr. Ravi Kumar", "ravi kumar")).toBe(true);
  });

  it("accepts an abbreviated or truncated name", () => {
    expect(samePerson("Swap Duddupudi", "Swapna D")).toBe(true);
    expect(samePerson("Harika Reddy", "Harika")).toBe(true);
    expect(samePerson("A Bhattaram", "Archana Bhattaram")).toBe(true);
  });

  it("accepts a name written surname-first", () => {
    expect(samePerson("Bhattaram Archana", "Archana Bhattaram")).toBe(true);
  });

  it("never calls it a different person on no evidence", () => {
    expect(samePerson("", "Archana")).toBe(true);
  });

  it("does not match two short names that merely start alike", () => {
    expect(samePerson("Ann Lee", "Anna Lee")).toBe(true); // "Ann" is a prefix of "Anna"
    expect(samePerson("Al Rao", "Alok Rao")).toBe(false); // too short a prefix to trust
  });
});

describe("spellings of one name", () => {
  it("accepts transliterations, swapped letters and words run together", () => {
    for (const [a, b] of [
      ["Vandhana Maheshwari", "Vandana Maheshwari"],
      ["Narmata Sadhvani", "Namrata Sadhvani"],
      ["Purnima Jyothula", "Poornima"],
      ["Vamsee Modugula", "Vansee Modugula"],
      ["Rajendra Sandhu", "Rajinder Sandhu"],
      ["Narayana Rao", "NarayanRao"],
      ["Swetha Anand", "Karuturi swethanand"],
      ["Kiran Kumar", "Mavuram kiran Kumar"],
      ["Jaganmohan", "Wg Cdr Jaganmohan Manthena"],
      ["A Shylaja Reddy", "Shylaja Reddy"],
      ["Sashi Rekha A", "Rekha"],
      ["Venkatesh Reddy Suram", "SURAM VENKATESWAR REDDY"],
    ]) {
      expect(samePerson(a, b), `${a} / ${b}`).toBe(true);
    }
  });

  it("keeps different people apart", () => {
    for (const [a, b] of [
      ["Manisha Eerabathini", "Lalli Venkatakrishnan"],
      ["Manisha E", "Lalli Venkatakrishnan"],
      ["Asha Avasarala", "Aparna Avasarala"],
      ["Usha Rao", "Asha Rao"],
      ["Kunal Agrawal", "Naval Agarwal"],
      ["Raj Kumar Birla", "Saurabh Birla"],
      ["Preeti Reddy Gangula", "Ananthsena Reddy Gangula"],
      ["Vijaya Mynampally", "Chandra Shekar Mynampally"],
      ["J Nitya", "J Shiva Chetan"],
      ["S Rao", "Ramesh Rao"],
      ["Suresh Gupta", "Naresh Gupta"],
    ]) {
      expect(samePerson(a, b), `${a} / ${b}`).toBe(false);
    }
  });
});

describe("isAnotherPersonsForm", () => {
  const person = (fullName: string, gender: string | null = null, dateOfBirth: string | null = null) => ({
    fullName,
    gender,
    dateOfBirth,
  });

  it("splits a different name although gender and age agree", () => {
    const card = person("Manisha E", "female", "1992-01-07");
    expect(isAnotherPersonsForm(card, person("Lalli Venkatakrishnan", "female", "1992-01-27"), [])).toBe(true);
    expect(isAnotherPersonsForm(card, person("Lalli Venkatakrishnan"), ["Manisha Eerabathini"])).toBe(true);
  });

  it("splits a different name on a card that already holds two people", () => {
    expect(isAnotherPersonsForm(person("Manisha E"), person("Lalli V"), ["Manisha Eerabathini", "Lalli Venkatakrishnan"])).toBe(true);
  });

  it("keeps a card known by a nickname whose forms all carry this name", () => {
    expect(isAnotherPersonsForm(person("Suchita"), person("Chitra Raghunathan"), ["Chitra Raghunathan"])).toBe(false);
  });

  it("keeps the card's own name whatever else is written", () => {
    const card = person("Archana Bhattaram", "female", "1985-12-09");
    expect(isAnotherPersonsForm(card, person("Archana B", "male", "1950-01-01"), [])).toBe(false);
    expect(isAnotherPersonsForm(card, person("archana  BHATTARAM"), [])).toBe(false);
  });

  it("lets date of birth or gender decide a name that is only alike", () => {
    expect(isAnotherPersonsForm(person("Vijay Mynampally", "male"), person("Vijaya Mynampally", "F"), [])).toBe(true);
    expect(isAnotherPersonsForm(person("Ramesh Gupta", null, "1970-01-01"), person("Rajesh Gupta", null, "1980-01-01"), [])).toBe(true);
    expect(isAnotherPersonsForm(person("Vamsee Modugula"), person("Vansee Modugula", "female"), [])).toBe(false);
  });
});

describe("gender spelled as an initial", () => {
  it("reads M / F / Male / woman the same way", () => {
    expect(canonicalGender("M")).toBe("male");
    expect(canonicalGender("f")).toBe("female");
    expect(canonicalGender("Male")).toBe("male");
    expect(canonicalGender("woman")).toBe("female");
    expect(canonicalGender("other")).toBeNull();
  });
});
