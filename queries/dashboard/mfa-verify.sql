-- Where a person goes on to after their code; without a second factor there is none to give.
SELECT json_build_object('redirectTo', page_of_ours(:next), 'organizationTitle', NULL) AS page, CASE WHEN NOT has_mfa(:userId) THEN '/account/security' END AS "goesTo"
