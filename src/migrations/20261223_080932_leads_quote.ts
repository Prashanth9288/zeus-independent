import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_leads_type" ADD VALUE 'quote';
  ALTER TABLE "leads" ADD COLUMN "whatsapp" varchar;
  ALTER TABLE "leads" ADD COLUMN "email" varchar;
  ALTER TABLE "leads" ADD COLUMN "consent_wording" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DELETE FROM "leads" WHERE "type" = 'quote';
  ALTER TABLE "leads" ALTER COLUMN "type" SET DATA TYPE text;
  DROP TYPE "public"."enum_leads_type";
  CREATE TYPE "public"."enum_leads_type" AS ENUM('enquiry', 'sell');
  ALTER TABLE "leads" ALTER COLUMN "type" SET DATA TYPE "public"."enum_leads_type" USING "type"::"public"."enum_leads_type";
  ALTER TABLE "leads" DROP COLUMN "whatsapp";
  ALTER TABLE "leads" DROP COLUMN "email";
  ALTER TABLE "leads" DROP COLUMN "consent_wording";`)
}
