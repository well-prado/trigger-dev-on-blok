-- What an organization asks of its people's second factor.
SELECT json_build_object('mfaRequired', COALESCE(s.mfa_required, false), 'mfaStepUpActions', COALESCE(array_to_json(s.code_before), '[]'), 'mfaStepUpWindowMinutes', COALESCE(s.minutes, 5),
  'userHasMfa', has_mfa(:userId), 'readOnly', (SELECT rights <> 'owner' FROM organization_members WHERE organization_id = :organizationId AND user_id = :userId)) AS page
FROM (SELECT) one LEFT JOIN organization_security s ON s.organization_id = :organizationId
