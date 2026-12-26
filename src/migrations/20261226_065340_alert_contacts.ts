import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "alert_contacts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"email" varchar NOT NULL,
  	"email_key" varchar NOT NULL,
  	"watch_id" integer NOT NULL,
  	"token_nonce" varchar NOT NULL,
  	"token_hash" varchar NOT NULL,
  	"consent_at" timestamp(3) with time zone NOT NULL,
  	"consent_wording" varchar NOT NULL,
  	"confirmed_at" timestamp(3) with time zone,
  	"last_low_usd" numeric,
  	"last_high_usd" numeric,
  	"last_alert_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "alert_contacts_id" integer;
  ALTER TABLE "alert_contacts" ADD CONSTRAINT "alert_contacts_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "alert_contacts_email_idx" ON "alert_contacts" USING btree ("email");
  CREATE INDEX "alert_contacts_email_key_idx" ON "alert_contacts" USING btree ("email_key");
  CREATE INDEX "alert_contacts_watch_idx" ON "alert_contacts" USING btree ("watch_id");
  CREATE UNIQUE INDEX "alert_contacts_token_hash_idx" ON "alert_contacts" USING btree ("token_hash");
  CREATE INDEX "alert_contacts_updated_at_idx" ON "alert_contacts" USING btree ("updated_at");
  CREATE INDEX "alert_contacts_created_at_idx" ON "alert_contacts" USING btree ("created_at");
  CREATE UNIQUE INDEX "email_watch_idx" ON "alert_contacts" USING btree ("email","watch_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_alert_contacts_fk" FOREIGN KEY ("alert_contacts_id") REFERENCES "public"."alert_contacts"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_alert_contacts_id_idx" ON "payload_locked_documents_rels" USING btree ("alert_contacts_id");`)
}

// Edited by hand (B-6.6, as for link_checks in B-5.4 and lookup_log in B-5.2): the link from the lock table is dropped
// before the table. As generated, DROP TABLE ... CASCADE removed that link first and the next line failed
// (tests/integration/migrations.int.test.ts, the undo tests).
export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_alert_contacts_fk";
  DROP INDEX "payload_locked_documents_rels_alert_contacts_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "alert_contacts_id";
  ALTER TABLE "alert_contacts" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "alert_contacts" CASCADE;`)
}
