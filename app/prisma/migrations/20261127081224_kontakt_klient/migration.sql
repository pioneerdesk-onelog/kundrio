-- Markierung „Klient“ (Bauplan Onboarding Teil 1, O1)
ALTER TABLE "Contact" ADD COLUMN     "careChangedAt" TIMESTAMP(3),
ADD COLUMN     "careStatus" TEXT;

-- Klienten kommen in keine Liste (keine Werbung): eine Sperre in der Datenbank deckt alle Wege ab
-- (Oberfläche, Brevo-API, Importe, MCP, Prozesse). Zeilen für markierte Kontakte werden still übersprungen.
CREATE OR REPLACE FUNCTION contact_list_member_no_care() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Contact" c WHERE c."id" = NEW."contactId" AND c."careStatus" IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS contact_list_member_no_care ON "ContactListMember";
CREATE TRIGGER contact_list_member_no_care BEFORE INSERT ON "ContactListMember"
  FOR EACH ROW EXECUTE FUNCTION contact_list_member_no_care();
