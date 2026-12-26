-- Who asks a person to set up their second factor; leads on when nobody does, or it is there already.
SELECT json_build_object('redirectTo', page_of_ours(:next), 'organizationTitle', asks_for_mfa(:userId)) AS page, CASE WHEN NOT is_locked_out(:userId) THEN page_of_ours(:next) END AS "goesTo"
