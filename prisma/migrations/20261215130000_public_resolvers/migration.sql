-- Public (signed-out) storefront bootstrap: an anonymous visitor only knows a website slug, an
-- outlet id, or a table QR token, but outlets/table_qr_codes are RLS-protected per tenant. These
-- SECURITY DEFINER functions resolve exactly those keys to ids (never business data); every
-- subsequent read/write still runs under normal tenant/outlet RLS. Only active outlets resolve.

CREATE OR REPLACE FUNCTION public_resolve_site(p_slug text)
RETURNS TABLE (tenant_id uuid, outlet_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = restaurant_cafe_management_os AS $$
  SELECT o.tenant_id, o.id FROM outlets o
   WHERE o.storefront_slug = lower(p_slug) AND o.storefront_status = 'ready' AND o.is_active
$$;

CREATE OR REPLACE FUNCTION public_resolve_outlet(p_outlet uuid)
RETURNS TABLE (tenant_id uuid, outlet_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = restaurant_cafe_management_os AS $$
  SELECT o.tenant_id, o.id FROM outlets o WHERE o.id = p_outlet AND o.is_active
$$;

CREATE OR REPLACE FUNCTION public_resolve_qr(p_token text)
RETURNS TABLE (tenant_id uuid, outlet_id uuid, table_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = restaurant_cafe_management_os AS $$
  SELECT q.tenant_id, q.outlet_id, q.table_id FROM table_qr_codes q
    JOIN outlets o ON o.id = q.outlet_id AND o.is_active
   WHERE q.token = p_token AND q.is_active
$$;

REVOKE ALL ON FUNCTION public_resolve_site(text), public_resolve_outlet(uuid), public_resolve_qr(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_resolve_site(text), public_resolve_outlet(uuid), public_resolve_qr(text) TO restro_app;
