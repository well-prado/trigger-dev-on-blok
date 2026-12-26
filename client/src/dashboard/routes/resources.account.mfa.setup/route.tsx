// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.account.mfa.setup/route.tsx.
import { MfaDisableDialog } from "~/routes/resources.account.mfa.setup/MfaDisableDialog";
import { MfaSetupDialog } from "~/routes/resources.account.mfa.setup/MfaSetupDialog";
import { MfaToggle } from "~/routes/resources.account.mfa.setup/MfaToggle";
import { useMfaSetup } from "~/routes/resources.account.mfa.setup/useMfaSetup";

export function MfaSetup({
  isEnabled,
  isRequired = false,
}: {
  isEnabled: boolean;
  isRequired?: boolean;
}) {
  const {
    state,
    actions,
    isQrDialogOpen,
    isRecoveryDialogOpen: _isRecoveryDialogOpen,
    isDisableDialogOpen,
  } = useMfaSetup(isEnabled);

  const handleToggle = (enabled: boolean) => {
    if (enabled && !state.isEnabled) {
      actions.enableMfa();
    } else if (!enabled && state.isEnabled) {
      actions.openDisableDialog();
    }
  };

  return (
    <>
      <MfaToggle isEnabled={state.isEnabled} isRequired={isRequired} onToggle={handleToggle} />

      <MfaSetupDialog
        isOpen={isQrDialogOpen}
        setupData={state.setupData}
        recoveryCodes={state.recoveryCodes}
        error={state.error}
        isSubmitting={state.isSubmitting}
        onValidate={actions.validateTotp}
        onCancel={actions.cancelSetup}
        onSaveRecoveryCodes={actions.saveRecoveryCodes}
      />

      <MfaDisableDialog
        isOpen={isDisableDialogOpen}
        isSubmitting={state.isSubmitting}
        error={state.error}
        onDisable={actions.disableMfa}
        onCancel={actions.cancelDisable}
      />
    </>
  );
}
