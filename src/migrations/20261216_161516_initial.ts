import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_users_role" AS ENUM('owner', 'editor', 'sales', 'system');
  CREATE TYPE "public"."enum_brands_status" AS ENUM('draft', 'active', 'archived');
  CREATE TYPE "public"."enum_brands_shopify_visibility" AS ENUM('live', 'hidden', 'unknown');
  CREATE TYPE "public"."enum_brands_shopify_source" AS ENUM('metaobject', 'theme_file');
  CREATE TYPE "public"."enum_watches_edition_type" AS ENUM('regular', 'limited', 'unique', 'discontinued', 'unknown');
  CREATE TYPE "public"."enum_watches_production_status" AS ENUM('in_production', 'discontinued', 'unique_or_commission', 'not_confirmed');
  CREATE TYPE "public"."enum_watches_audience" AS ENUM('men', 'ladies', 'unisex', 'unspecified');
  CREATE TYPE "public"."enum_watches_status" AS ENUM('draft', 'active', 'archived');
  CREATE TYPE "public"."enum_watches_shopify_visibility" AS ENUM('live', 'hidden', 'unknown');
  CREATE TYPE "public"."enum_watches_shopify_source" AS ENUM('metaobject', 'theme_file');
  CREATE TYPE "public"."enum_redirects_kind" AS ENUM('brand', 'watch');
  CREATE TYPE "public"."enum_market_notes_basis" AS ENUM('brand_list_price', 'auction_results', 'dealer_listings', 'mixed');
  CREATE TYPE "public"."enum_market_notes_position" AS ENUM('above', 'around', 'below');
  CREATE TYPE "public"."enum_market_notes_scope" AS ENUM('reference', 'model');
  CREATE TYPE "public"."enum_price_points_kind" AS ENUM('auction', 'dealer_listing', 'brand_list_price');
  CREATE TYPE "public"."enum_import_runs_status" AS ENUM('running', 'blocked', 'failed', 'pending_approval', 'approved', 'applied');
  CREATE TYPE "public"."enum_leads_type" AS ENUM('enquiry', 'sell');
  CREATE TYPE "public"."enum_audit_events_action" AS ENUM('create', 'update', 'delete');
  CREATE TYPE "public"."enum_images_permission" AS ENUM('public_credited', 'cleared', 'not_cleared', 'removed_on_request');
  CREATE TABLE "users_sessions" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"created_at" timestamp(3) with time zone,
  	"expires_at" timestamp(3) with time zone NOT NULL
  );
  
  CREATE TABLE "users" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"role" "enum_users_role" NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"enable_a_p_i_key" boolean,
  	"api_key" varchar,
  	"api_key_index" varchar,
  	"email" varchar NOT NULL,
  	"reset_password_token" varchar,
  	"reset_password_expiration" timestamp(3) with time zone,
  	"salt" varchar,
  	"hash" varchar,
  	"reset_password_requested_at" timestamp(3) with time zone,
  	"login_attempts" numeric DEFAULT 0,
  	"lock_until" timestamp(3) with time zone
  );
  
  CREATE TABLE "brands" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"handle" varchar NOT NULL,
  	"source_handle" varchar,
  	"name" varchar NOT NULL,
  	"country" varchar,
  	"origin" varchar,
  	"founded" varchar,
  	"founders" varchar,
  	"ownership" varchar,
  	"tier" varchar,
  	"story" varchar,
  	"why_collectible" varchar,
  	"production_note" varchar,
  	"website" varchar,
  	"instagram_handle" varchar,
  	"in_store_collection_id" varchar,
  	"status" "enum_brands_status" DEFAULT 'draft' NOT NULL,
  	"ever_active" boolean DEFAULT false,
  	"shopify_visibility" "enum_brands_shopify_visibility",
  	"shopify_source" "enum_brands_shopify_source",
  	"ads_excluded" boolean DEFAULT true,
  	"under_retail" boolean DEFAULT false,
  	"under_retail_evidence_retailer_name" varchar,
  	"under_retail_evidence_url" varchar,
  	"under_retail_evidence_checked_on" timestamp(3) with time zone,
  	"under_retail_evidence_verified" boolean DEFAULT false,
  	"excluded" boolean DEFAULT false,
  	"data_source_note" varchar,
  	"seo_title" varchar,
  	"seo_description" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "watch_collections" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"brand_id" integer NOT NULL,
  	"name" varchar NOT NULL,
  	"handle" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "watches" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"handle" varchar NOT NULL,
  	"source_handle" varchar,
  	"brand_id" integer NOT NULL,
  	"watch_collection_id" integer,
  	"title" varchar NOT NULL,
  	"subtitle" varchar,
  	"reference" varchar,
  	"model_key" varchar,
  	"edition_type" "enum_watches_edition_type" DEFAULT 'unknown',
  	"production_status" "enum_watches_production_status" DEFAULT 'not_confirmed',
  	"audience" "enum_watches_audience" DEFAULT 'unspecified',
  	"last_checked" timestamp(3) with time zone,
  	"case_material" varchar,
  	"case_diameter_mm" numeric,
  	"case_diameter_text" varchar,
  	"case_text" varchar,
  	"thickness_mm" numeric,
  	"dial_colour" varchar,
  	"strap" varchar,
  	"movement" varchar,
  	"calibre" varchar,
  	"power_reserve_h" numeric,
  	"water_resistance_m" numeric,
  	"complications" varchar,
  	"limited_to" numeric,
  	"year_introduced" numeric,
  	"year_discontinued" numeric,
  	"year_text" varchar,
  	"description" varchar,
  	"retail_price_usd" numeric,
  	"retail_price_original" numeric,
  	"retail_currency" varchar,
  	"retail_price_as_of_text" varchar,
  	"retail_source_url" varchar,
  	"source_url" varchar,
  	"imported_at" timestamp(3) with time zone,
  	"import_run_id" varchar,
  	"import_hash" varchar,
  	"status" "enum_watches_status" DEFAULT 'draft' NOT NULL,
  	"ever_active" boolean DEFAULT false,
  	"shopify_visibility" "enum_watches_shopify_visibility",
  	"shopify_source" "enum_watches_shopify_source",
  	"next_market_refresh" timestamp(3) with time zone,
  	"next_retail_refresh" timestamp(3) with time zone,
  	"no_data_until" timestamp(3) with time zone,
  	"percent_claim_percent" numeric,
  	"percent_claim_reference" varchar,
  	"percent_claim_mrp" numeric,
  	"percent_claim_compared_price" numeric,
  	"percent_claim_currency" varchar,
  	"percent_claim_mrp_url" varchar,
  	"percent_claim_compared_url" varchar,
  	"percent_claim_checked_on" timestamp(3) with time zone,
  	"percent_claim_verified" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "watches_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "redirects" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"kind" "enum_redirects_kind" NOT NULL,
  	"from" varchar NOT NULL,
  	"to" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "market_notes" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"watch_id" integer NOT NULL,
  	"low_usd" numeric,
  	"high_usd" numeric,
  	"date" timestamp(3) with time zone NOT NULL,
  	"basis" "enum_market_notes_basis" NOT NULL,
  	"data_points" numeric,
  	"position" "enum_market_notes_position",
  	"scope" "enum_market_notes_scope",
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "market_notes_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "value_history" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"watch_id" integer NOT NULL,
  	"year" numeric NOT NULL,
  	"usd" numeric NOT NULL,
  	"source" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "facts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"brand_id" integer,
  	"watch_id" integer,
  	"statement" varchar NOT NULL,
  	"source_url" varchar NOT NULL,
  	"verified" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "price_points" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"watch_id" integer NOT NULL,
  	"kind" "enum_price_points_kind" NOT NULL,
  	"amount_usd" numeric NOT NULL,
  	"date" timestamp(3) with time zone NOT NULL,
  	"source_url" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "sources" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"url" varchar NOT NULL,
  	"robots_note" varchar,
  	"daily_limit" numeric,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "import_runs" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"brand_id" integer,
  	"source_id" integer,
  	"started_at" timestamp(3) with time zone NOT NULL,
  	"finished_at" timestamp(3) with time zone,
  	"status" "enum_import_runs_status" NOT NULL,
  	"diff" jsonb,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "leads" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"type" "enum_leads_type" NOT NULL,
  	"code" varchar NOT NULL,
  	"watch_id" integer,
  	"brand_id" integer,
  	"page" varchar,
  	"country" varchar,
  	"currency" varchar,
  	"utm_source" varchar,
  	"name" varchar,
  	"contact" varchar,
  	"consent_at" timestamp(3) with time zone,
  	"assigned_to_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "fx_rates" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"currency" varchar NOT NULL,
  	"date" timestamp(3) with time zone NOT NULL,
  	"per_usd" numeric NOT NULL,
  	"source" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "audit_events" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"entity" varchar NOT NULL,
  	"entity_id" varchar NOT NULL,
  	"action" "enum_audit_events_action" NOT NULL,
  	"user_email" varchar,
  	"changes" jsonb,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "images" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"watch_id" integer NOT NULL,
  	"brand_id" integer NOT NULL,
  	"url" varchar NOT NULL,
  	"position" numeric DEFAULT 0 NOT NULL,
  	"alt" varchar,
  	"credit" varchar,
  	"source_url" varchar,
  	"permission" "enum_images_permission" DEFAULT 'not_cleared' NOT NULL,
  	"fill_frame" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "payload_kv" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"key" varchar NOT NULL,
  	"data" jsonb NOT NULL
  );
  
  CREATE TABLE "payload_locked_documents" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"global_slug" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "payload_locked_documents_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer,
  	"brands_id" integer,
  	"watch_collections_id" integer,
  	"watches_id" integer,
  	"redirects_id" integer,
  	"market_notes_id" integer,
  	"value_history_id" integer,
  	"facts_id" integer,
  	"price_points_id" integer,
  	"sources_id" integer,
  	"import_runs_id" integer,
  	"leads_id" integer,
  	"fx_rates_id" integer,
  	"audit_events_id" integer,
  	"images_id" integer
  );
  
  CREATE TABLE "payload_preferences" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"key" varchar,
  	"value" jsonb,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "payload_preferences_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"users_id" integer
  );
  
  CREATE TABLE "payload_migrations" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar,
  	"batch" numeric,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "users_sessions" ADD CONSTRAINT "users_sessions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "watch_collections" ADD CONSTRAINT "watch_collections_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "watches" ADD CONSTRAINT "watches_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "watches" ADD CONSTRAINT "watches_watch_collection_id_watch_collections_id_fk" FOREIGN KEY ("watch_collection_id") REFERENCES "public"."watch_collections"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "watches_texts" ADD CONSTRAINT "watches_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."watches"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "market_notes" ADD CONSTRAINT "market_notes_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "market_notes_texts" ADD CONSTRAINT "market_notes_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."market_notes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "value_history" ADD CONSTRAINT "value_history_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "facts" ADD CONSTRAINT "facts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "facts" ADD CONSTRAINT "facts_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "price_points" ADD CONSTRAINT "price_points_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "leads" ADD CONSTRAINT "leads_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "leads" ADD CONSTRAINT "leads_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "leads" ADD CONSTRAINT "leads_assigned_to_id_users_id_fk" FOREIGN KEY ("assigned_to_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "images" ADD CONSTRAINT "images_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "images" ADD CONSTRAINT "images_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_locked_documents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_brands_fk" FOREIGN KEY ("brands_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_watch_collections_fk" FOREIGN KEY ("watch_collections_id") REFERENCES "public"."watch_collections"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_watches_fk" FOREIGN KEY ("watches_id") REFERENCES "public"."watches"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_redirects_fk" FOREIGN KEY ("redirects_id") REFERENCES "public"."redirects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_market_notes_fk" FOREIGN KEY ("market_notes_id") REFERENCES "public"."market_notes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_value_history_fk" FOREIGN KEY ("value_history_id") REFERENCES "public"."value_history"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_facts_fk" FOREIGN KEY ("facts_id") REFERENCES "public"."facts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_price_points_fk" FOREIGN KEY ("price_points_id") REFERENCES "public"."price_points"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_sources_fk" FOREIGN KEY ("sources_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_import_runs_fk" FOREIGN KEY ("import_runs_id") REFERENCES "public"."import_runs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_leads_fk" FOREIGN KEY ("leads_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_fx_rates_fk" FOREIGN KEY ("fx_rates_id") REFERENCES "public"."fx_rates"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_audit_events_fk" FOREIGN KEY ("audit_events_id") REFERENCES "public"."audit_events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_images_fk" FOREIGN KEY ("images_id") REFERENCES "public"."images"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_preferences"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "users_sessions_order_idx" ON "users_sessions" USING btree ("_order");
  CREATE INDEX "users_sessions_parent_id_idx" ON "users_sessions" USING btree ("_parent_id");
  CREATE INDEX "users_updated_at_idx" ON "users" USING btree ("updated_at");
  CREATE INDEX "users_created_at_idx" ON "users" USING btree ("created_at");
  CREATE UNIQUE INDEX "users_email_idx" ON "users" USING btree ("email");
  CREATE UNIQUE INDEX "brands_handle_idx" ON "brands" USING btree ("handle");
  CREATE UNIQUE INDEX "brands_source_handle_idx" ON "brands" USING btree ("source_handle");
  CREATE INDEX "brands_status_idx" ON "brands" USING btree ("status");
  CREATE INDEX "brands_updated_at_idx" ON "brands" USING btree ("updated_at");
  CREATE INDEX "brands_created_at_idx" ON "brands" USING btree ("created_at");
  CREATE INDEX "watch_collections_brand_idx" ON "watch_collections" USING btree ("brand_id");
  CREATE UNIQUE INDEX "watch_collections_handle_idx" ON "watch_collections" USING btree ("handle");
  CREATE INDEX "watch_collections_updated_at_idx" ON "watch_collections" USING btree ("updated_at");
  CREATE INDEX "watch_collections_created_at_idx" ON "watch_collections" USING btree ("created_at");
  CREATE UNIQUE INDEX "watches_handle_idx" ON "watches" USING btree ("handle");
  CREATE UNIQUE INDEX "watches_source_handle_idx" ON "watches" USING btree ("source_handle");
  CREATE INDEX "watches_brand_idx" ON "watches" USING btree ("brand_id");
  CREATE INDEX "watches_watch_collection_idx" ON "watches" USING btree ("watch_collection_id");
  CREATE INDEX "watches_reference_idx" ON "watches" USING btree ("reference");
  CREATE INDEX "watches_model_key_idx" ON "watches" USING btree ("model_key");
  CREATE INDEX "watches_import_run_id_idx" ON "watches" USING btree ("import_run_id");
  CREATE INDEX "watches_status_idx" ON "watches" USING btree ("status");
  CREATE INDEX "watches_updated_at_idx" ON "watches" USING btree ("updated_at");
  CREATE INDEX "watches_created_at_idx" ON "watches" USING btree ("created_at");
  CREATE INDEX "watches_texts_order_parent" ON "watches_texts" USING btree ("order","parent_id");
  CREATE INDEX "redirects_from_idx" ON "redirects" USING btree ("from");
  CREATE INDEX "redirects_updated_at_idx" ON "redirects" USING btree ("updated_at");
  CREATE INDEX "redirects_created_at_idx" ON "redirects" USING btree ("created_at");
  CREATE UNIQUE INDEX "kind_from_idx" ON "redirects" USING btree ("kind","from");
  CREATE INDEX "market_notes_watch_idx" ON "market_notes" USING btree ("watch_id");
  CREATE INDEX "market_notes_updated_at_idx" ON "market_notes" USING btree ("updated_at");
  CREATE INDEX "market_notes_created_at_idx" ON "market_notes" USING btree ("created_at");
  CREATE INDEX "market_notes_texts_order_parent" ON "market_notes_texts" USING btree ("order","parent_id");
  CREATE INDEX "value_history_watch_idx" ON "value_history" USING btree ("watch_id");
  CREATE INDEX "value_history_updated_at_idx" ON "value_history" USING btree ("updated_at");
  CREATE INDEX "value_history_created_at_idx" ON "value_history" USING btree ("created_at");
  CREATE INDEX "facts_brand_idx" ON "facts" USING btree ("brand_id");
  CREATE INDEX "facts_watch_idx" ON "facts" USING btree ("watch_id");
  CREATE INDEX "facts_updated_at_idx" ON "facts" USING btree ("updated_at");
  CREATE INDEX "facts_created_at_idx" ON "facts" USING btree ("created_at");
  CREATE INDEX "price_points_watch_idx" ON "price_points" USING btree ("watch_id");
  CREATE INDEX "price_points_updated_at_idx" ON "price_points" USING btree ("updated_at");
  CREATE INDEX "price_points_created_at_idx" ON "price_points" USING btree ("created_at");
  CREATE UNIQUE INDEX "sources_name_idx" ON "sources" USING btree ("name");
  CREATE INDEX "sources_updated_at_idx" ON "sources" USING btree ("updated_at");
  CREATE INDEX "sources_created_at_idx" ON "sources" USING btree ("created_at");
  CREATE INDEX "import_runs_brand_idx" ON "import_runs" USING btree ("brand_id");
  CREATE INDEX "import_runs_source_idx" ON "import_runs" USING btree ("source_id");
  CREATE INDEX "import_runs_status_idx" ON "import_runs" USING btree ("status");
  CREATE INDEX "import_runs_updated_at_idx" ON "import_runs" USING btree ("updated_at");
  CREATE INDEX "import_runs_created_at_idx" ON "import_runs" USING btree ("created_at");
  CREATE INDEX "leads_code_idx" ON "leads" USING btree ("code");
  CREATE INDEX "leads_watch_idx" ON "leads" USING btree ("watch_id");
  CREATE INDEX "leads_brand_idx" ON "leads" USING btree ("brand_id");
  CREATE INDEX "leads_assigned_to_idx" ON "leads" USING btree ("assigned_to_id");
  CREATE INDEX "leads_updated_at_idx" ON "leads" USING btree ("updated_at");
  CREATE INDEX "leads_created_at_idx" ON "leads" USING btree ("created_at");
  CREATE INDEX "fx_rates_currency_idx" ON "fx_rates" USING btree ("currency");
  CREATE INDEX "fx_rates_date_idx" ON "fx_rates" USING btree ("date");
  CREATE INDEX "fx_rates_updated_at_idx" ON "fx_rates" USING btree ("updated_at");
  CREATE INDEX "fx_rates_created_at_idx" ON "fx_rates" USING btree ("created_at");
  CREATE INDEX "audit_events_entity_idx" ON "audit_events" USING btree ("entity");
  CREATE INDEX "audit_events_entity_id_idx" ON "audit_events" USING btree ("entity_id");
  CREATE INDEX "audit_events_user_email_idx" ON "audit_events" USING btree ("user_email");
  CREATE INDEX "audit_events_updated_at_idx" ON "audit_events" USING btree ("updated_at");
  CREATE INDEX "audit_events_created_at_idx" ON "audit_events" USING btree ("created_at");
  CREATE INDEX "images_watch_idx" ON "images" USING btree ("watch_id");
  CREATE INDEX "images_brand_idx" ON "images" USING btree ("brand_id");
  CREATE INDEX "images_updated_at_idx" ON "images" USING btree ("updated_at");
  CREATE INDEX "images_created_at_idx" ON "images" USING btree ("created_at");
  CREATE UNIQUE INDEX "payload_kv_key_idx" ON "payload_kv" USING btree ("key");
  CREATE INDEX "payload_locked_documents_global_slug_idx" ON "payload_locked_documents" USING btree ("global_slug");
  CREATE INDEX "payload_locked_documents_updated_at_idx" ON "payload_locked_documents" USING btree ("updated_at");
  CREATE INDEX "payload_locked_documents_created_at_idx" ON "payload_locked_documents" USING btree ("created_at");
  CREATE INDEX "payload_locked_documents_rels_order_idx" ON "payload_locked_documents_rels" USING btree ("order");
  CREATE INDEX "payload_locked_documents_rels_parent_idx" ON "payload_locked_documents_rels" USING btree ("parent_id");
  CREATE INDEX "payload_locked_documents_rels_path_idx" ON "payload_locked_documents_rels" USING btree ("path");
  CREATE INDEX "payload_locked_documents_rels_users_id_idx" ON "payload_locked_documents_rels" USING btree ("users_id");
  CREATE INDEX "payload_locked_documents_rels_brands_id_idx" ON "payload_locked_documents_rels" USING btree ("brands_id");
  CREATE INDEX "payload_locked_documents_rels_watch_collections_id_idx" ON "payload_locked_documents_rels" USING btree ("watch_collections_id");
  CREATE INDEX "payload_locked_documents_rels_watches_id_idx" ON "payload_locked_documents_rels" USING btree ("watches_id");
  CREATE INDEX "payload_locked_documents_rels_redirects_id_idx" ON "payload_locked_documents_rels" USING btree ("redirects_id");
  CREATE INDEX "payload_locked_documents_rels_market_notes_id_idx" ON "payload_locked_documents_rels" USING btree ("market_notes_id");
  CREATE INDEX "payload_locked_documents_rels_value_history_id_idx" ON "payload_locked_documents_rels" USING btree ("value_history_id");
  CREATE INDEX "payload_locked_documents_rels_facts_id_idx" ON "payload_locked_documents_rels" USING btree ("facts_id");
  CREATE INDEX "payload_locked_documents_rels_price_points_id_idx" ON "payload_locked_documents_rels" USING btree ("price_points_id");
  CREATE INDEX "payload_locked_documents_rels_sources_id_idx" ON "payload_locked_documents_rels" USING btree ("sources_id");
  CREATE INDEX "payload_locked_documents_rels_import_runs_id_idx" ON "payload_locked_documents_rels" USING btree ("import_runs_id");
  CREATE INDEX "payload_locked_documents_rels_leads_id_idx" ON "payload_locked_documents_rels" USING btree ("leads_id");
  CREATE INDEX "payload_locked_documents_rels_fx_rates_id_idx" ON "payload_locked_documents_rels" USING btree ("fx_rates_id");
  CREATE INDEX "payload_locked_documents_rels_audit_events_id_idx" ON "payload_locked_documents_rels" USING btree ("audit_events_id");
  CREATE INDEX "payload_locked_documents_rels_images_id_idx" ON "payload_locked_documents_rels" USING btree ("images_id");
  CREATE INDEX "payload_preferences_key_idx" ON "payload_preferences" USING btree ("key");
  CREATE INDEX "payload_preferences_updated_at_idx" ON "payload_preferences" USING btree ("updated_at");
  CREATE INDEX "payload_preferences_created_at_idx" ON "payload_preferences" USING btree ("created_at");
  CREATE INDEX "payload_preferences_rels_order_idx" ON "payload_preferences_rels" USING btree ("order");
  CREATE INDEX "payload_preferences_rels_parent_idx" ON "payload_preferences_rels" USING btree ("parent_id");
  CREATE INDEX "payload_preferences_rels_path_idx" ON "payload_preferences_rels" USING btree ("path");
  CREATE INDEX "payload_preferences_rels_users_id_idx" ON "payload_preferences_rels" USING btree ("users_id");
  CREATE INDEX "payload_migrations_updated_at_idx" ON "payload_migrations" USING btree ("updated_at");
  CREATE INDEX "payload_migrations_created_at_idx" ON "payload_migrations" USING btree ("created_at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "users_sessions" CASCADE;
  DROP TABLE "users" CASCADE;
  DROP TABLE "brands" CASCADE;
  DROP TABLE "watch_collections" CASCADE;
  DROP TABLE "watches" CASCADE;
  DROP TABLE "watches_texts" CASCADE;
  DROP TABLE "redirects" CASCADE;
  DROP TABLE "market_notes" CASCADE;
  DROP TABLE "market_notes_texts" CASCADE;
  DROP TABLE "value_history" CASCADE;
  DROP TABLE "facts" CASCADE;
  DROP TABLE "price_points" CASCADE;
  DROP TABLE "sources" CASCADE;
  DROP TABLE "import_runs" CASCADE;
  DROP TABLE "leads" CASCADE;
  DROP TABLE "fx_rates" CASCADE;
  DROP TABLE "audit_events" CASCADE;
  DROP TABLE "images" CASCADE;
  DROP TABLE "payload_kv" CASCADE;
  DROP TABLE "payload_locked_documents" CASCADE;
  DROP TABLE "payload_locked_documents_rels" CASCADE;
  DROP TABLE "payload_preferences" CASCADE;
  DROP TABLE "payload_preferences_rels" CASCADE;
  DROP TABLE "payload_migrations" CASCADE;
  DROP TYPE "public"."enum_users_role";
  DROP TYPE "public"."enum_brands_status";
  DROP TYPE "public"."enum_brands_shopify_visibility";
  DROP TYPE "public"."enum_brands_shopify_source";
  DROP TYPE "public"."enum_watches_edition_type";
  DROP TYPE "public"."enum_watches_production_status";
  DROP TYPE "public"."enum_watches_audience";
  DROP TYPE "public"."enum_watches_status";
  DROP TYPE "public"."enum_watches_shopify_visibility";
  DROP TYPE "public"."enum_watches_shopify_source";
  DROP TYPE "public"."enum_redirects_kind";
  DROP TYPE "public"."enum_market_notes_basis";
  DROP TYPE "public"."enum_market_notes_position";
  DROP TYPE "public"."enum_market_notes_scope";
  DROP TYPE "public"."enum_price_points_kind";
  DROP TYPE "public"."enum_import_runs_status";
  DROP TYPE "public"."enum_leads_type";
  DROP TYPE "public"."enum_audit_events_action";
  DROP TYPE "public"."enum_images_permission";`)
}
