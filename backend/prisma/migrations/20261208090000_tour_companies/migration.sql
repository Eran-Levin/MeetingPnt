-- Tour operators (MPNT-38): a company, its office staff and its list of leaders.
ALTER TYPE "UserRole" ADD VALUE 'operator' BEFORE 'user';

CREATE TYPE "CompanyPersonKind" AS ENUM ('staff', 'leader');

CREATE TABLE "companies" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "company_people" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "kind" "CompanyPersonKind" NOT NULL,
    "user_id" TEXT,
    "email" CITEXT NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "token_hash" TEXT,
    "expires_at" TIMESTAMP(3),
    "previous_role" "UserRole",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "company_people_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "company_people_token_hash_key" ON "company_people"("token_hash");
CREATE UNIQUE INDEX "company_people_company_id_kind_email_key" ON "company_people"("company_id", "kind", "email");
CREATE INDEX "company_people_user_id_idx" ON "company_people"("user_id");
CREATE INDEX "company_people_email_idx" ON "company_people"("email");

ALTER TABLE "company_people" ADD CONSTRAINT "company_people_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "company_people" ADD CONSTRAINT "company_people_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
