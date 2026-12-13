import { z } from "zod";


export const UtcTimestamp = z.iso.datetime();


export const ZonedTimestamp = z.iso.datetime({ offset: true });

// time zone name like "Asia/Kathmandu"
export const IanaTimeZone = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: "Invalid IANA time zone" },
);

// money is always integer, cents in usd
export const Cents = z.int().nonnegative();
