-- Two sources staff can put on a lead.
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'add_on';
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'google_search';
