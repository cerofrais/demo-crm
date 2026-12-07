-- Analytics, clinical forms, visit history and UHID get permissions of their own.
--
-- A saved role list replaces the built-in one entirely, so without this every
-- role an admin has customised would lose those screens on deploy. Each saved
-- list gains exactly what it could already do under the old permissions.
UPDATE "RolePermissionOverride" AS o
SET "permissions" = o."permissions" || ARRAY(
  SELECT n.permission
  FROM (VALUES
    (1, 'analytics.view',   'dashboard.view' = ANY (o."permissions")),
    (2, 'analytics.manage', 'dashboard.view' = ANY (o."permissions") AND 'leads.manage' = ANY (o."permissions")),
    (3, 'clinical.view',    'health.view' = ANY (o."permissions")),
    (4, 'clinical.edit',    'health.edit' = ANY (o."permissions")),
    (5, 'visits.view',      'guests.view' = ANY (o."permissions")),
    (6, 'visits.onLead',    o."permissions" && ARRAY['leads.view', 'guests.view', 'health.view']),
    (7, 'visits.export',    'dashboard.view' = ANY (o."permissions")),
    (8, 'uhid.issue',       o."permissions" && ARRAY['health.edit', 'rooms.manage'])
  ) AS n(position, permission, held)
  WHERE n.held AND NOT n.permission = ANY (o."permissions")
  ORDER BY n.position
);
