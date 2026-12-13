import { test } from "node:test";
import assert from "node:assert/strict";
import { birthdateFromParts, daysInMonth, yearOptions } from "../../src/lib/age/birthdate.ts";
import { ageFromBirthdate } from "../../src/lib/age/token.ts";

test("fecha a partir de los tres selectores", () => {
  assert.equal(birthdateFromParts("1", "5", "1990"), "1990-05-01");
  assert.equal(birthdateFromParts("29", "2", "2004"), "2004-02-29");
  assert.equal(birthdateFromParts("29", "2", "2005"), null, "29 de febrero en año no bisiesto");
  assert.equal(birthdateFromParts("31", "4", "1990"), null, "31 de abril no existe");
  assert.equal(birthdateFromParts("", "5", "1990"), null, "incompleta");
  assert.equal(birthdateFromParts("0", "13", "1990"), null);
  assert.equal(daysInMonth(2, 2000), 29);
  assert.equal(daysInMonth(2, 1900), 28);
});

test("años del selector: del actual hacia atrás, sin insinuar los 18", () => {
  const years = yearOptions(new Date("2026-12-13T12:00:00"));
  assert.equal(years[0], 2026);
  assert.equal(years.at(-1), 1926);
  assert.equal(years.length, 101);
});

test("mayoría de edad en los límites", () => {
  const now = new Date("2026-12-13T12:00:00");
  assert.equal(ageFromBirthdate("2008-12-13", now), 18, "cumple 18 hoy");
  assert.equal(ageFromBirthdate("2008-12-14", now), 17, "cumple 18 mañana");
  assert.equal(ageFromBirthdate("2008-02-29", new Date("2026-02-28T12:00:00")), 17, "nacido un 29/2: aún no cumple en año no bisiesto");
  assert.equal(ageFromBirthdate("2008-02-29", new Date("2026-03-01T12:00:00")), 18);
  assert.equal(ageFromBirthdate("2030-01-01", now), null, "fecha futura");
  assert.equal(ageFromBirthdate("1990-02-31", now), null, "31 de febrero no existe");
  assert.equal(ageFromBirthdate("1990-5-1", now), null, "formato no estricto");
  assert.equal(ageFromBirthdate("1990-05-01T00:00", now), null);
});
