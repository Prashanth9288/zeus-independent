import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_import_runs_status" ADD VALUE 'rejected';`)
}

// A rejected run is kept, as 'failed': the old list has no word for "a person said no", and a run that went back to
// 'pending_approval' could be approved by mistake.
export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "import_runs" ALTER COLUMN "status" SET DATA TYPE text;
  UPDATE "import_runs" SET "status" = 'failed' WHERE "status" = 'rejected';
  DROP TYPE "public"."enum_import_runs_status";
  CREATE TYPE "public"."enum_import_runs_status" AS ENUM('running', 'blocked', 'failed', 'pending_approval', 'approved', 'applied');
  ALTER TABLE "import_runs" ALTER COLUMN "status" SET DATA TYPE "public"."enum_import_runs_status" USING "status"::"public"."enum_import_runs_status";`)
}
