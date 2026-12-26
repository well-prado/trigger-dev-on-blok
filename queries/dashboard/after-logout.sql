-- Where a person who signed out goes: to sign in, and then to the page of ours that they were sent for.
SELECT '/login' || COALESCE('?redirectTo=' || url_encoded(NULLIF(page_of_ours(CAST(:redirectTo AS text)), '/')), '') AS path
