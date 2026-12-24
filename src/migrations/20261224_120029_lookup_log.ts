import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_lookup_log_scope" AS ENUM('reference', 'model');
  CREATE TYPE "public"."enum_lookup_log_outcome" AS ENUM('range', 'retail_only', 'no_data', 'mixed_variants', 'single_listing_no_retail', 'retail_without_source', 'retail_without_date', 'no_reference', 'blocked');
  CREATE TABLE "lookup_log" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"date" timestamp(3) with time zone NOT NULL,
  	"watch_id" integer NOT NULL,
  	"brand_handle" varchar NOT NULL,
  	"reference" varchar,
  	"model_key" varchar,
  	"scope" "enum_lookup_log_scope" NOT NULL,
  	"outcome" "enum_lookup_log_outcome" NOT NULL,
  	"listings_found" numeric,
  	"listings_matched" numeric,
  	"listings_used" numeric,
  	"note_written" boolean DEFAULT false,
  	"dropped" jsonb,
  	"next_lookup_on" timestamp(3) with time zone,
  	"reason" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "lookup_log_id" integer;
  ALTER TABLE "lookup_log" ADD CONSTRAINT "lookup_log_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "lookup_log_date_idx" ON "lookup_log" USING btree ("date");
  CREATE INDEX "lookup_log_watch_idx" ON "lookup_log" USING btree ("watch_id");
  CREATE INDEX "lookup_log_brand_handle_idx" ON "lookup_log" USING btree ("brand_handle");
  CREATE INDEX "lookup_log_outcome_idx" ON "lookup_log" USING btree ("outcome");
  CREATE INDEX "lookup_log_updated_at_idx" ON "lookup_log" USING btree ("updated_at");
  CREATE INDEX "lookup_log_created_at_idx" ON "lookup_log" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_lookup_log_fk" FOREIGN KEY ("lookup_log_id") REFERENCES "public"."lookup_log"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_lookup_log_id_idx" ON "payload_locked_documents_rels" USING btree ("lookup_log_id");`)
}

// Edited by hand (B-5.2, as for link_checks in B-5.4): the link from the lock table is dropped before the table. As
// generated, DROP TABLE ... CASCADE removed that link first and the next line failed
// (tests/integration/migrations.int.test.ts, the undo tests).
export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_lookup_log_fk";
  DROP INDEX "payload_locked_documents_rels_lookup_log_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "lookup_log_id";
  ALTER TABLE "lookup_log" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "lookup_log" CASCADE;
  DROP TYPE "public"."enum_lookup_log_scope";
  DROP TYPE "public"."enum_lookup_log_outcome";`)
}
