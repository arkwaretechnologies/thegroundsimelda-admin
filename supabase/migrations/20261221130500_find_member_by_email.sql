CREATE OR REPLACE FUNCTION public.find_member_profile_by_email(
  p_email text,
  p_branch_id uuid DEFAULT NULL
)
RETURNS TABLE (id uuid, full_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO public, auth
AS $$
  SELECT p.id, coalesce(p.full_name, 'Member') AS full_name
  FROM public.profiles p
  INNER JOIN auth.users u ON u.id = p.id
  WHERE lower(u.email) = lower(trim(p_email))
    AND coalesce(p.status, 'active') = 'active'
    AND (
      p_branch_id IS NULL
      OR p.branch_id IS NULL
      OR p.branch_id = p_branch_id
    )
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_member_profile_by_email(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_member_profile_by_email(text, uuid) TO authenticated;