-- The seller on guest invoices is Splara Wellness Private Limited (the company
-- behind Trē Wellness). Name and registered address are taken from the
-- Splara Wellness invoice (OCT_26_SPLARAwellness_INV02). GSTIN and bank
-- details are NOT in that document for Splara — the bank account on it is the
-- supplier's — so they are left for the Billing settings page.
--
-- Only fills a settings row nobody has edited yet: if the legal name is
-- already set, whatever is there stays.
UPDATE "BillingSettings"
SET "legalName" = 'SPLARA WELLNESS PRIVATE LIMITED',
    "addressLines" = E'Global Erudite School, 1-3/38 39/P/14, SY NO 38 & 39,\nKOTHAGUDA PO, MADEENAGUDA, Kondapur, Hyderabad,\nRangareddy, Telangana, 500084',
    "stateName" = CASE WHEN "stateName" = '' THEN 'Telangana' ELSE "stateName" END,
    "updatedAt" = now()
WHERE "id" = 'default' AND "legalName" = '';
