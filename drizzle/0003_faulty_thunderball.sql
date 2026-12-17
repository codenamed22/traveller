CREATE TABLE "assistant_memory" (
	"owner" text NOT NULL,
	"scope" text NOT NULL,
	"notes" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_memory_owner_scope_pk" PRIMARY KEY("owner","scope")
);
