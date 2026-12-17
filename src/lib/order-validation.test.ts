import {
  CALIFORNIA_DIVORCE_UNAVAILABLE_MESSAGE,
  isNewCertificateUnavailable,
} from "./certificate-availability.js";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Order } from "../models/order.js";
import {
  COUNTY_UNAVAILABLE_MESSAGE,
  NEW_YORK_COUNTY_UNAVAILABLE_MESSAGE,
  validateCorrection,
  createOrderSchema,
  isCountyTemporarilyUnavailable,
  validateGeoSelection,
  validateOrderSubmission,
} from "./order-validation.js";

function base(certificate: "BIRTH" | "DEATH" | "MARRIAGE" | "DIVORCE" = "BIRTH") {
  return {
    stateSlug: "alabama",
    stateCode: "AL",
    stateName: "Alabama",
    certificate,
    county: "Jefferson",
    city: "Birmingham",
    reason: "Passport / travel",
    applicant: {
      relationship: "Parent",
      firstName: "Jane",
      lastName: "Doe",
      dateOfBirth: "1990-05-20",
      phone: "+15550100100",
      email: "jane@example.com",
    },
    requestorSsn: "123-45-6789",
    addresses: {
      home: { line1: "1 Main St", city: "Birmingham", state: "AL", postalCode: "35203" },
      shipping: { line1: "1 Main St", city: "Birmingham", state: "AL", postalCode: "35203" },
      billing: { line1: "1 Main St", city: "Birmingham", state: "AL", postalCode: "35203" },
    },
    destinationType: "domestic" as const,
    copies: 1,
    rush: false,
    consents: {
      accurate: true,
      govtId: true,
      terms: true,
      privacy: true,
      refund: true,
      processingPayment: true,
    },
    processingAuthorization: {
      accepted: true as const,
      text: "I authorize USVC to charge the complete total shown on my order.",
      acceptedAt: new Date().toISOString(),
    },
    paymentCard: { number: "4111 1111 1111 1111", expiry: "12/30", securityCode: "123" },
    signature: "Jane Doe",
    totalCents: 14900,
  };
}

const SUBJECTS = {
  BIRTH: {
    subject: {
      firstName: "Baby",
      middleName: "Ann",
      lastName: "Doe",
      suffix: "None",
      eventDate: "2020-01-15",
      sex: "Female",
      subjectMaidenLastName: "Doe",
      stillLiving: "Yes",
      parentsMarriedAtBirth: "Yes",
    },
    family: {
      motherFirstName: "Jane",
      motherCurrentLastName: "Doe",
      motherLastName: "Smith",
      fatherStatus: "Unknown",
    },
  },
  DEATH: {
    subject: {
      firstName: "John",
      middleName: "Michael",
      lastName: "Doe",
      eventDate: "2024-05-01",
      sex: "Male",
      race: "Caucasian (White)",
    },
    family: {},
  },
  MARRIAGE: {
    subject: {
      firstName: "Jane",
      lastName: "Doe",
      eventDate: "2019-06-20",
      sex: "Female",
      maidenLastName: "Smith",
    },
    family: {
      spouseFirstName: "John",
      spouseLastName: "Doe",
      spouseSex: "Male",
      spouseMaidenLastName: "Doe",
    },
  },
  DIVORCE: {
    subject: {
      firstName: "Jane",
      lastName: "Doe",
      eventDate: "2021-03-10",
      sex: "Female",
      maidenLastName: "Smith",
    },
    family: {
      spouseFirstName: "John",
      spouseLastName: "Doe",
      spouseSex: "Male",
      spouseMaidenLastName: "Doe",
    },
  },
} as const;

for (const cert of ["BIRTH", "DEATH", "MARRIAGE", "DIVORCE"] as const) {
  test(`accepts a complete ${cert} application`, () => {
    const input = createOrderSchema.parse({ ...base(cert), ...SUBJECTS[cert] });
    const result = validateOrderSubmission(input);
    assert.equal(result.ok, true, JSON.stringify(result.errors));
  });
}

test("verify-before-payment skips card checks when the card is absent", () => {
  const { paymentCard: _stripped, ...rest } = { ...base("BIRTH"), ...SUBJECTS.BIRTH };
  const input = createOrderSchema.parse(rest);
  const result = validateOrderSubmission(input, { requireCard: false });
  assert.deepEqual(
    Object.keys(result.errors).filter((key) => key.startsWith("paymentCard.")),
    [],
  );
});

test("creation still requires the card", () => {
  const { paymentCard: _stripped, ...rest } = { ...base("BIRTH"), ...SUBJECTS.BIRTH };
  const input = createOrderSchema.parse(rest);
  const result = validateOrderSubmission(input);
  assert.equal(result.errors["paymentCard.number"] !== undefined, true);
});

test("strips legacy consent fields without failing validation", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    consents: {
      ...base("BIRTH").consents,
      independent: true,
      openAiEmailMatching: true,
    },
  });
  assert.equal((input.consents as Record<string, unknown>).independent, undefined);
  assert.equal((input.consents as Record<string, unknown>).openAiEmailMatching, undefined);
  assert.equal(validateOrderSubmission(input).ok, true);
});

test("does not require a birth subject suffix", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    subject: {
      firstName: "Baby",
      middleName: "Ann",
      lastName: "Doe",
      eventDate: "2020-01-15",
      sex: "Female",
      subjectMaidenLastName: "Doe",
      stillLiving: "Yes",
      parentsMarriedAtBirth: "Yes",
    },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.errors["subject.suffix"], undefined);
});

test("removes legacy name-history and alternate-spelling subject fields", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    subject: {
      ...SUBJECTS.BIRTH.subject,
      subjectNameChanged: "Yes",
      subjectSpelling: "Yes",
      previousFirstName: "Old",
      previousMiddleName: "Name",
      previousLastName: "Doe",
      nameChangeContext: "Marriage",
      alternateSpelling: "Doh",
    },
  });
  assert.equal(input.subject["subjectNameChanged"], undefined);
  assert.equal(input.subject["subjectSpelling"], undefined);
  assert.equal(input.subject["previousLastName"], undefined);
  assert.equal(input.subject["alternateSpelling"], undefined);
  assert.equal(input.subject["firstName"], "Baby");
});

test("removes the legacy requestor previous-last-name field", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    applicant: { ...base("BIRTH").applicant, previousLastName: "Doe" },
  });
  assert.equal("previousLastName" in input.applicant, false);
});

test("rejects missing required birth fields", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    subject: { firstName: "" },
    family: {},
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["subject.firstName"] ?? result.errors["subject.lastName"]);
});

test("requires father names when father status is known", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    family: { ...SUBJECTS.BIRTH.family, fatherStatus: "Known" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["family.fatherFirstName"]);
});

test("requires requestor date of birth for every birth record", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    applicant: { ...base("BIRTH").applicant, dateOfBirth: "" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["applicant.dateOfBirth"]);
});

test("requires the USVR birth subject fields", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    subject: { firstName: "Baby", lastName: "Doe", eventDate: "2020-01-15", sex: "Female" },
    family: {
      motherFirstName: "Jane",
      motherCurrentLastName: "Doe",
      motherLastName: "Smith",
      fatherStatus: "Unknown",
    },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  for (const key of ["subject.subjectMaidenLastName", "subject.stillLiving"]) {
    assert.ok(result.errors[key], `expected error for ${key}`);
  }
  assert.equal(result.errors["subject.middleName"], undefined);
});

test("subject middle name is optional", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    subject: { ...SUBJECTS.BIRTH.subject, middleName: "" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.errors["subject.middleName"], undefined);
});

test("maiden name is optional for a Male birth subject", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    subject: { ...SUBJECTS.BIRTH.subject, sex: "Male", subjectMaidenLastName: "" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
});

test("rejects unknown father when the requestor is the father", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    applicant: { ...base("BIRTH").applicant, relationship: "Father" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["family.fatherStatus"]);
});

test("enforces the county birth event window and 90-day wait", () => {
  for (const [eventDate, key] of [
    ["1905-12-31", "subject.eventDate"],
    [new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), "subject.eventDate"],
  ] as const) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      subject: { ...SUBJECTS.BIRTH.subject, eventDate },
    });
    const result = validateOrderSubmission(input);
    assert.equal(result.ok, false, eventDate);
    assert.ok(result.errors[key], eventDate);
  }
});

test("requires requestor date of birth for every death record", () => {
  const input = createOrderSchema.parse({
    ...base("DEATH"),
    ...SUBJECTS.DEATH,
    applicant: { ...base("DEATH").applicant, dateOfBirth: "" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["applicant.dateOfBirth"]);
});

test("requires the USVR death subject fields", () => {
  const input = createOrderSchema.parse({
    ...base("DEATH"),
    subject: { firstName: "John", lastName: "Doe", eventDate: "2024-05-01" },
    family: {},
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["subject.sex"], "expected error for subject.sex");
  assert.equal(result.errors["subject.middleName"], undefined);
});

test("race is optional on a death record", () => {
  const input = createOrderSchema.parse({
    ...base("DEATH"),
    ...SUBJECTS.DEATH,
    subject: { ...SUBJECTS.DEATH.subject, race: "" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
});

test("requires requestor date of birth for every marriage record", () => {
  const input = createOrderSchema.parse({
    ...base("MARRIAGE"),
    ...SUBJECTS.MARRIAGE,
    applicant: { ...base("MARRIAGE").applicant, dateOfBirth: "" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["applicant.dateOfBirth"]);
});

test("requires the USVR marriage subject fields", () => {
  const input = createOrderSchema.parse({
    ...base("MARRIAGE"),
    subject: { firstName: "Jane", lastName: "Doe", eventDate: "2019-06-20" },
    family: { spouseFirstName: "John", spouseLastName: "Doe" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  for (const key of ["subject.sex", "family.spouseSex"]) {
    assert.ok(result.errors[key], `expected error for ${key}`);
  }
});

test("requires requestor date of birth for every divorce record", () => {
  const input = createOrderSchema.parse({
    ...base("DIVORCE"),
    ...SUBJECTS.DIVORCE,
    applicant: { ...base("DIVORCE").applicant, dateOfBirth: "" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["applicant.dateOfBirth"]);
});

test("requires the USVR divorce subject fields", () => {
  const input = createOrderSchema.parse({
    ...base("DIVORCE"),
    subject: { firstName: "Jane", lastName: "Doe" },
    family: { spouseFirstName: "John", spouseLastName: "Doe" },
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  for (const key of ["subject.eventDate", "subject.sex", "family.spouseSex"]) {
    assert.ok(result.errors[key], `expected error for ${key}`);
  }
});

test("rejects wrong totals", () => {
  const badTotal = createOrderSchema.parse({ ...base("BIRTH"), ...SUBJECTS.BIRTH, totalCents: 1 });
  assert.equal(validateOrderSubmission(badTotal).ok, false);
});

test("validates county/city against the Alabama dataset", () => {
  assert.equal(validateGeoSelection("AL", "Jefferson", "Birmingham"), true);
  assert.equal(validateGeoSelection("AL", "Nope", "Birmingham"), false);
  assert.equal(validateGeoSelection("AL", "Jefferson", "Nowhere"), false);
});

test("blocks temporarily unavailable California counties", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    stateSlug: "california",
    stateCode: "CA",
    stateName: "California",
    county: "San Francisco",
    city: "San Francisco",
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.equal(result.errors["county"], COUNTY_UNAVAILABLE_MESSAGE);
  assert.equal(isCountyTemporarilyUnavailable("CA", "Santa Barbara"), true);
  assert.equal(isCountyTemporarilyUnavailable("CA", "Los Angeles"), false);
  assert.equal(isCountyTemporarilyUnavailable("AL", "Lake"), false);
});

test("rejects Puerto Rico, Vermont and Wyoming submissions (listed but not orderable)", () => {
  for (const [slug, code, name] of [
    ["puerto-rico", "PR", "Puerto Rico"],
    ["vermont", "VT", "Vermont"],
    ["wyoming", "WY", "Wyoming"],
  ] as const) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      stateSlug: slug,
      stateCode: code,
      stateName: name,
    });
    const result = validateOrderSubmission(input);
    assert.equal(result.ok, false);
    assert.equal(result.errors["state"], "We don't currently accept orders for this state.");
  }
});

test("requires SSN and DOB for California birth records", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    stateSlug: "california",
    stateCode: "CA",
    stateName: "California",
    county: "Los Angeles",
    city: "Los Angeles",
    requestorSsn: "",
  });
  const result = validateOrderSubmission(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors["requestorSsn"]);
});

test("requires SSN for every certificate type", () => {
  for (const cert of ["BIRTH", "DEATH", "MARRIAGE", "DIVORCE"] as const) {
    const input = createOrderSchema.parse({ ...base(cert), ...SUBJECTS[cert], requestorSsn: "" });
    const result = validateOrderSubmission(input);
    assert.equal(result.ok, false, cert);
    assert.ok(result.errors["requestorSsn"], cert);
  }
});

test("order document stores secrets only as ciphertext in confidentialData", async () => {
  const doc = new Order({
    publicNumber: "USVC-BI-20260921-TEST01",
    stateSlug: "alabama",
    stateName: "Alabama",
    stateCode: "AL",
    certificate: "BIRTH",
    geo: { county: "Autauga", city: "Autaugaville" },
    reason: "Personal records",
    applicant: {
      relationship: "Parent",
      firstName: "T",
      lastName: "R",
      phone: "1",
      email: "t@example.com",
    },
    confidentialData: {
      ssnEnc: "v1.v1.aXY=.Y2lwaGVy.dGFn",
      cardNumberEnc: "v1.v1.aXY=.Y2lwaGVy.dGFn",
      cardExpiryEnc: "v1.v1.aXY=.Y2lwaGVy.dGFn",
      cardCvcEnc: "v1.v1.aXY=.Y2lwaGVy.dGFn",
      keyId: "v1",
      encryptedAt: new Date(),
    },
    copies: 1,
    consents: {
      accurate: true,
      govtId: true,
      terms: true,
      privacy: true,
      refund: true,
      processingPayment: true,
    },
    signature: "T R",
    pricing: { serviceCents: 14900, rushCents: 0, totalCents: 14900 },
    amountCents: 14900,
  });
  await doc.validate();
  assert.equal((doc as any).requestorSsn, undefined);
  assert.equal((doc as any).paymentCard, undefined);
  assert.equal(doc.confidentialData.ssnEnc, "v1.v1.aXY=.Y2lwaGVy.dGFn");
});

test("requires an E.164 phone number with country code", () => {
  const good = createOrderSchema.parse({ ...base("BIRTH"), ...SUBJECTS.BIRTH });
  assert.equal(validateOrderSubmission(good).ok, true);
  for (const [phone, key] of [
    ["555010010", "applicant.phone"],
    ["(555) 010-0100", "applicant.phone"],
    ["15550100100", "applicant.phone"],
    ["+123456", "applicant.phone"],
    ["abcdefghij", "applicant.phone"],
  ] as const) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      applicant: { ...base("BIRTH").applicant, phone },
    });
    const result = validateOrderSubmission(input);
    assert.equal(result.ok, false, phone);
    assert.ok(result.errors[key], JSON.stringify(result.errors));
  }
  for (const phone of ["+15550100100", "+442071234567", "+919828280020"]) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      applicant: { ...base("BIRTH").applicant, phone },
    });
    assert.equal(validateOrderSubmission(input).ok, true, phone);
  }
});

test("rejects implausible Social Security Numbers", () => {
  for (const [ssn, valid] of [
    ["123-45-6789", true],
    ["123456789", true],
    ["000-12-3456", false],
    ["666-12-3456", false],
    ["900-12-3456", false],
    ["123-00-3456", false],
    ["123-45-0000", false],
    ["123-45-678", false],
  ] as const) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      requestorSsn: ssn,
    });
    assert.equal(validateOrderSubmission(input).ok, valid, ssn);
  }
});

test("rejects invalid copy counts (maximum nine)", () => {
  for (const copies of [0, -1, 1.5, 10, 20]) {
    const schema = createOrderSchema.safeParse({ ...base("BIRTH"), ...SUBJECTS.BIRTH, copies });
    assert.equal(schema.success, false);
  }
});

test("accepts nine discounted copies", () => {
  const input = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    copies: 9,
    totalCents: 66100,
  });
  assert.equal(
    validateOrderSubmission(input).ok,
    true,
    JSON.stringify(validateOrderSubmission(input).errors),
  );
});

test("validates card brand, Luhn, expiry, and CVV", () => {
  const good = createOrderSchema.parse({ ...base("BIRTH"), ...SUBJECTS.BIRTH });
  assert.equal(validateOrderSubmission(good).ok, true);
  for (const [patch, key] of [
    [{ number: "378282246310005" }, "paymentCard.number"],
    [{ number: "6011111111111117" }, "paymentCard.number"],
    [{ number: "4111111111111112" }, "paymentCard.number"],
    [{ expiry: "01/20" }, "paymentCard.expiry"],
    [{ expiry: "13/30" }, "paymentCard.expiry"],
    [{ securityCode: "12" }, "paymentCard.securityCode"],
    [{ securityCode: "1234" }, "paymentCard.securityCode"],
  ] as const) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      paymentCard: { number: "4111111111111111", expiry: "12/30", securityCode: "123", ...patch },
    });
    const result = validateOrderSubmission(input);
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.ok(result.errors[key], JSON.stringify(result.errors));
  }
  const mc = createOrderSchema.parse({
    ...base("BIRTH"),
    ...SUBJECTS.BIRTH,
    paymentCard: { number: "5555555555554444", expiry: "12/30", securityCode: "123" },
  });
  assert.equal(validateOrderSubmission(mc).ok, true);
});

const newYorkGeo = JSON.parse(
  readFileSync(new URL("../data/geo/NY.json", import.meta.url), "utf8"),
) as { counties: { name: string; cities: string[] }[] };
const unavailableNewYorkCounties = ["New York", "Kings", "Bronx", "Richmond", "Queens"];
function newYorkInput(certificate: "BIRTH" | "DEATH" | "MARRIAGE" | "DIVORCE", county: string) {
  const city = newYorkGeo.counties.find((row) => row.name === county)!.cities[0];
  return createOrderSchema.parse({
    ...base(certificate),
    ...SUBJECTS[certificate],
    stateSlug: "new-york",
    stateCode: "NY",
    stateName: "New York",
    county,
    city,
  });
}

const newYorkCertificateTypes = ["BIRTH", "DEATH", "MARRIAGE", "DIVORCE"] as const;
test("NY restrictions cover all four certificate types for submission, verification/recovery and corrections", () => {
  for (const certificate of newYorkCertificateTypes)
    for (const county of unavailableNewYorkCounties) {
      const input = newYorkInput(certificate, county);
      for (const result of [
        validateOrderSubmission(input),
        validateOrderSubmission({ ...input, paymentCard: undefined }, { requireCard: false }),
        validateOrderSubmission({ ...input, requestorSsn: "" }, { storedSsn: true }),
        validateCorrection(input),
      ]) {
        assert.equal(result.ok, false);
        assert.equal(result.errors.county, NEW_YORK_COUNTY_UNAVAILABLE_MESSAGE);
      }
    }
});
test("other NY counties remain available for all four certificate types", () => {
  for (const certificate of newYorkCertificateTypes) {
    const input = newYorkInput(certificate, "Albany");
    assert.equal(validateOrderSubmission(input).ok, true);
    assert.equal(validateCorrection(input).ok, true);
  }
  assert.equal(isCountyTemporarilyUnavailable("ny", " QUEENS "), true);
  assert.equal(isCountyTemporarilyUnavailable("NY", "Queensbury"), false);
});
test("California county restrictions remain certificate-independent", () => {
  for (const county of [
    "San Francisco",
    "San Bernardino",
    "Yolo",
    "Riverside",
    "Del Norte",
    "Lake",
    "Sutter",
    "Kings",
    "Santa Barbara",
  ])
    assert.equal(isCountyTemporarilyUnavailable("CA", county), true);
  assert.equal(isCountyTemporarilyUnavailable("CA", "Los Angeles"), false);
});

test("HTTP create, verification, and stored checkout reject all four NY certificate types before payment or DB writes", async (t) => {
  // Import routes only after selecting isolated, non-live test configuration.
  Object.assign(process.env, {
    NODE_ENV: "test",
    MONGODB_URI: "mongodb://127.0.0.1:1/unused_county_test",
    FRONTEND_URL: "http://localhost:3100",
    JWT_ACCESS_SECRET: "a".repeat(32),
    JWT_REFRESH_SECRET: "b".repeat(32),
    STRIPE_SECRET_KEY: "sk_test_county_only",
    STRIPE_PUBLISHABLE_KEY: "pk_test_county_only",
    STRIPE_WEBHOOK_SECRET: "whsec_county_only",
    PAYMENT_ENVIRONMENT: "test",
    SENSITIVE_ENCRYPTION_KEY: "ab".repeat(32),
    EMAIL_ENABLED: "false",
    ANALYTICS_ENABLED: "false",
    OPENAI_CONVERSIONS_ENABLED: "false",
  });
  const { default: express } = await import("express");
  const { ordersRouter } = await import("../routes/orders.js");
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/orders", ordersRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    for (const answer of ["", "Unknown"]) {
      const input = createOrderSchema.parse({
        ...base("BIRTH"),
        ...SUBJECTS.BIRTH,
        subject: { ...SUBJECTS.BIRTH.subject, parentsMarriedAtBirth: answer },
      });
      for (const path of ["/orders", "/orders/verify-before-payment"]) {
        const response = await fetch(origin + path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.11" },
          body: JSON.stringify(input),
        });
        assert.equal(response.status, 422);
        const body = (await response.json()) as { errors: Record<string, string> };
        assert.equal(body.errors["subject.parentsMarriedAtBirth"], "Please select Yes or No.");
      }
    }
    for (const answer of ["Yes", "No"]) {
      const response = await fetch(origin + "/orders/verify-before-payment", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.11" },
        body: JSON.stringify({
          ...base("BIRTH"),
          ...SUBJECTS.BIRTH,
          subject: { ...SUBJECTS.BIRTH.subject, parentsMarriedAtBirth: answer },
        }),
      });
      assert.equal(response.status, 200);
    }
    for (const certificate of newYorkCertificateTypes)
      for (const county of unavailableNewYorkCounties) {
        for (const path of ["/orders", "/orders/verify-before-payment"]) {
          const response = await fetch(origin + path, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(newYorkInput(certificate, county)),
          });
          assert.equal(response.status, 422);
          const body = (await response.json()) as { errors: Record<string, string> };
          assert.equal(body.errors.county, NEW_YORK_COUNTY_UNAVAILABLE_MESSAGE);
        }
      }
    // A fresh synthetic IP keeps this regression independent of creation-rate limits.
    for (const county of ["Los Angeles", "San Francisco"])
      for (const path of ["/orders", "/orders/verify-before-payment"]) {
        const response = await fetch(origin + path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.10" },
          body: JSON.stringify({
            ...base("DIVORCE"),
            ...SUBJECTS.DIVORCE,
            stateCode: "CA",
            stateSlug: "california",
            stateName: "California",
            county,
          }),
        });
        assert.equal(response.status, 422);
        const body = (await response.json()) as { message: string; errors: Record<string, string> };
        assert.equal(body.message, CALIFORNIA_DIVORCE_UNAVAILABLE_MESSAGE);
        assert.equal(body.errors.certificate, CALIFORNIA_DIVORCE_UNAVAILABLE_MESSAGE);
      }
    let checkoutCertificate: (typeof newYorkCertificateTypes)[number] = "BIRTH";
    const findOrder = t.mock.method(Order, "findById", async () => ({
      stateCode: "NY",
      certificate: checkoutCertificate,
      geo: { county: "Queens" },
    }));
    for (const certificate of newYorkCertificateTypes) {
      checkoutCertificate = certificate;
      const checkout = await fetch(origin + "/orders/existing/checkout-session", {
        method: "POST",
      });
      assert.equal(checkout.status, 422);
      const body = (await checkout.json()) as { errors: Record<string, string> };
      assert.equal(body.errors.county, NEW_YORK_COUNTY_UNAVAILABLE_MESSAGE);
    }
    assert.equal(findOrder.mock.callCount(), 4);
    assert.equal(Order.db.readyState, 0, "no database connection is used");
    const available = await fetch(origin + "/orders/verify-before-payment", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(newYorkInput("MARRIAGE", "Albany")),
    });
    assert.equal(available.status, 200);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

for (const certificate of ["MARRIAGE", "DIVORCE"] as const) {
  test(`${certificate} requires maiden names only for the corresponding female spouse`, () => {
    for (const sex of ["Male", "Female"])
      for (const spouseSex of ["Male", "Female"]) {
        const input = createOrderSchema.parse({
          ...base(certificate),
          ...SUBJECTS[certificate],
          subject: { ...SUBJECTS[certificate].subject, sex, maidenLastName: "" },
          family: { ...SUBJECTS[certificate].family, spouseSex, spouseMaidenLastName: "" },
        });
        for (const result of [validateOrderSubmission(input), validateCorrection(input)]) {
          assert.equal(Boolean(result.errors["subject.maidenLastName"]), sex === "Female");
          assert.equal(
            Boolean(result.errors["family.spouseMaidenLastName"]),
            spouseSex === "Female",
          );
        }
      }
  });
}

test("county event ranges apply equally to submission and correction without a global cutoff", () => {
  for (const [certificate, year] of [
    ["BIRTH", 1866],
    ["DEATH", 1877],
    ["MARRIAGE", 1852],
  ] as const) {
    for (const [eventDate, rejected] of [
      [`${year}-01-01`, false],
      [`${year - 1}-12-31`, true],
    ] as const) {
      const input = createOrderSchema.parse({
        ...base(certificate),
        ...SUBJECTS[certificate],
        stateCode: "CA",
        stateSlug: "california",
        stateName: "California",
        county: "Los Angeles",
        city: "Los Angeles",
        subject: { ...SUBJECTS[certificate].subject, eventDate },
      });
      for (const result of [validateOrderSubmission(input), validateCorrection(input)])
        assert.equal(
          Boolean(result.errors["subject.eventDate"]),
          rejected,
          `${certificate} ${eventDate}`,
        );
    }
  }
  const noRange = createOrderSchema.parse({
    ...base("DIVORCE"),
    ...SUBJECTS.DIVORCE,
    stateCode: "CA",
    stateSlug: "california",
    stateName: "California",
    county: "Los Angeles",
    city: "Los Angeles",
    subject: { ...SUBJECTS.DIVORCE.subject, eventDate: "1850-01-01" },
  });
  for (const result of [validateOrderSubmission(noRange), validateCorrection(noRange)])
    assert.equal(result.errors["subject.eventDate"], undefined);
});

test("California divorce new-request rule does not enter shared recovery validation", () => {
  assert.equal(isNewCertificateUnavailable("ca", "DIVORCE"), true);
  for (const certificate of ["BIRTH", "DEATH", "MARRIAGE"])
    assert.equal(isNewCertificateUnavailable("CA", certificate), false);
  assert.equal(isNewCertificateUnavailable("AL", "DIVORCE"), false);
  const input = createOrderSchema.parse({
    ...base("DIVORCE"),
    ...SUBJECTS.DIVORCE,
    stateCode: "CA",
    stateSlug: "california",
    stateName: "California",
    county: "Los Angeles",
    city: "Los Angeles",
  });
  assert.equal(validateOrderSubmission(input).ok, true, "existing recovery remains allowed");
  assert.equal(validateCorrection(input).ok, true);
});

test("birth parents marriage answer is required for submission and pre-payment verification", () => {
  for (const answer of [undefined, "", "yes", "Unknown", "true"]) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      subject: Object.fromEntries(
        Object.entries({ ...SUBJECTS.BIRTH.subject, parentsMarriedAtBirth: answer }).filter(
          ([, value]) => value !== undefined,
        ),
      ),
    });
    for (const result of [
      validateOrderSubmission(input),
      validateOrderSubmission(input, { requireCard: false }),
    ]) {
      assert.equal(result.ok, false);
      assert.equal(result.errors["subject.parentsMarriedAtBirth"], "Please select Yes or No.");
    }
  }
  for (const answer of ["Yes", "No"]) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      subject: Object.fromEntries(
        Object.entries({ ...SUBJECTS.BIRTH.subject, parentsMarriedAtBirth: answer }).filter(
          ([, value]) => value !== undefined,
        ),
      ),
    });
    assert.equal(validateOrderSubmission(input).ok, true);
    assert.equal(validateOrderSubmission(input, { requireCard: false }).ok, true);
    assert.equal(new Order(input).subject.get("parentsMarriedAtBirth"), answer);
  }
});

test("CS can correct parents marriage answers and keep legacy missing answers", () => {
  for (const answer of [undefined, "", "Yes", "No", "Unknown", "yes", " "]) {
    const input = createOrderSchema.parse({
      ...base("BIRTH"),
      ...SUBJECTS.BIRTH,
      subject: Object.fromEntries(
        Object.entries({ ...SUBJECTS.BIRTH.subject, parentsMarriedAtBirth: answer }).filter(
          ([, value]) => value !== undefined,
        ),
      ),
    });
    const result = validateCorrection(input);
    assert.equal(result.ok, answer === undefined || ["", "Yes", "No"].includes(answer));
    if (!result.ok) assert.ok(result.errors["subject.parentsMarriedAtBirth"]);
  }
  for (const certificate of ["DEATH", "MARRIAGE", "DIVORCE"] as const) {
    const input = createOrderSchema.parse({ ...base(certificate), ...SUBJECTS[certificate] });
    assert.equal(validateOrderSubmission(input).ok, true);
    assert.equal(validateCorrection(input).ok, true);
  }
});
