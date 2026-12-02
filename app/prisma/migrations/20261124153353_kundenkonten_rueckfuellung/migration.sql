-- Datenmigration (Bauplan BAUPLAN_KUNDENKONTEN_BETREIBER.md): bestehendes Konto = Betreiber (Pioneerdesk),
-- alle bisherigen Benutzer gehören dazu; aktive Inhaber werden Betreiber.
UPDATE "Agency" SET "kind" = 'operator' WHERE "id" = (SELECT "id" FROM "Agency" ORDER BY "createdAt" ASC LIMIT 1);
UPDATE "User" SET "agencyId" = (SELECT "id" FROM "Agency" WHERE "kind" = 'operator' ORDER BY "createdAt" ASC LIMIT 1) WHERE "agencyId" IS NULL;
UPDATE "User" SET "operator" = true WHERE "agencyRole" = 'owner' AND "active" = true;
