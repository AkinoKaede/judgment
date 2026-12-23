import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { defaultThreshold, type Incident, type Rules } from "../shared.ts";

export const branches = sqliteTable(
  "branches",
  {
    chat: integer().primaryKey(),
    title: text().notNull(),
    inviter: integer(),
    membership: text({ enum: ["active", "leaving", "left"] })
      .notNull()
      .default("left"),
    revision: integer().notNull(),
    changed_at: integer().notNull(),
    leave_after: integer().notNull().default(0),
    supergroup: integer().notNull().default(0),
    ai: integer().notNull().default(1),
    rules: text({ mode: "json" }).$type<Rules>().notNull(),
    version: integer().notNull().default(0),
    threshold: real().notNull().default(defaultThreshold),
    observe: integer().notNull().default(0),
  },
  (t) => [
    index("branches_membership").on(t.membership, t.leave_after),
    check("valid_threshold", sql`${t.threshold} between 0 and 100`),
  ],
);

export const passes = sqliteTable(
  "passes",
  {
    ticket: text().primaryKey(),
    chat: integer().notNull(),
    applicant: integer().notNull(),
    query_id: text().unique(),
    update_id: integer().notNull().unique(),
    created: integer().notNull(),
    status: text({ enum: ["waiting", "sent", "queued", "approved"] })
      .notNull()
      .default("waiting"),
    lease: integer().notNull().default(0),
  },
  (t) => [
    uniqueIndex("passes_applicant").on(t.chat, t.applicant),
    index("passes_created").on(t.created),
  ],
);

export const consents = sqliteTable(
  "consents",
  {
    chat: integer().notNull(),
    member: integer().notNull(),
    profile: integer().notNull().default(0),
    granted: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.chat, t.member] })],
);

export const memberships = sqliteTable(
  "memberships",
  {
    chat: integer().notNull(),
    member: integer().notNull(),
    joined: integer(),
    changed: integer().notNull(),
    revision: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.chat, t.member] })],
);

// Store only the identifiers and timestamps needed for a rolling, replay-safe count.
export const posts = sqliteTable(
  "posts",
  {
    chat: integer().notNull(),
    member: integer().notNull(),
    published: integer().notNull(),
    message: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.chat, t.member, t.published, t.message] }),
    index("posts_expiry").on(t.published),
  ],
);

export const incidents = sqliteTable(
  "incidents",
  {
    chat: integer().notNull(),
    message: integer().notNull(),
    member: integer().notNull(),
    revision: integer().notNull(),
    author: text().notNull(),
    signal: text().$type<Incident["signal"]>().notNull(),
    risk: real(),
    status: text().$type<Incident["status"]>().notNull().default("pending"),
    sanction: text().$type<Incident["sanction"]>(),
    muteUntil: integer("mute_until"),
    activity: text({ mode: "json" }).$type<Incident["activity"]>(),
    recommendation: text({ mode: "json" }).$type<Incident["recommendation"]>(),
    removal: integer().notNull().default(0),
    reviewed: integer().notNull().default(0),
    hidden: integer().notNull().default(0),
    lease: integer().notNull().default(0),
    created: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.chat, t.message] }),
    index("incidents_member").on(t.chat, t.member, t.created),
    index("incidents_queue").on(t.chat, t.status, t.created),
    index("incidents_created").on(t.created),
    index("incidents_reviewed").on(t.chat, t.reviewed, t.created),
  ],
);

export const deliveries = sqliteTable(
  "deliveries",
  {
    chat: integer().notNull(),
    message: integer().notNull(),
    fingerprint: text().notNull(),
    published: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.chat, t.message] }),
    index("deliveries_expiry").on(t.published),
    index("deliveries_window").on(t.chat, t.fingerprint, t.published),
  ],
);

export const budget = sqliteTable("budget", {
  day: integer().primaryKey(),
  spent: real().notNull(),
});
