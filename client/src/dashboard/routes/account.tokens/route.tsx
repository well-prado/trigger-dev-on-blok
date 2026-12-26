// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/account.tokens/route.tsx.
import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import { BookOpenIcon, ExclamationTriangleIcon, ShieldCheckIcon, TrashIcon } from "@heroicons/react/20/solid";
import { ShieldExclamationIcon } from "@heroicons/react/24/solid";
import { DialogClose } from "@radix-ui/react-dialog";
import { useState } from "react";
import { z } from "zod";
import { ExpiryDatePicker, type ExpiryPreset } from "~/components/ExpiryDatePicker";
import { WhenAgentUnavailable } from "~/components/dashboard-agent/WhenAgentUnavailable";
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { McpClientName } from "~/components/mcp/McpClientName";
import { Badge } from "~/components/primitives/Badge";
import { Button, LinkButton } from "~/components/primitives/Buttons";
import { Callout } from "~/components/primitives/Callout";
import { ClipboardField } from "~/components/primitives/ClipboardField";
import { DateTime } from "~/components/primitives/DateTime";
import { Dialog, DialogContent, DialogHeader, DialogTrigger } from "~/components/primitives/Dialog";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormButtons } from "~/components/primitives/FormButtons";
import { FormError } from "~/components/primitives/FormError";
import { Hint } from "~/components/primitives/Hint";
import { Input } from "~/components/primitives/Input";
import { InputGroup } from "~/components/primitives/InputGroup";
import { Label } from "~/components/primitives/Label";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import { Select, SelectItem } from "~/components/primitives/Select";
import { Table, TableBlankRow, TableBody, TableCell, TableCellMenu, TableHeader, TableHeaderCell, TableRow } from "~/components/primitives/Table";
import { SimpleTooltip } from "~/components/primitives/Tooltip";
import type { CreatedPersonalAccessToken, ObfuscatedPersonalAccessToken, PersonalAccessTokenExpiryOption, RouteData } from "~/data.gen";
import { Form, useActionData, useFetcher, useTypedLoaderData } from "~/remix";
import { apiKeyExpiryDay, apiKeyExpiryTimestamp } from "~/utils/apiKeyExpiry";
import { parseWithZod } from "~/utils/conform";
import { hasConnectionTypes, mcpClientKindLabel } from "~/utils/mcpClient";
import { pageMeta } from "~/utils/pageTitle";
import { docsPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Personal Access Tokens");

// Shared between the create-token panel hint and the listing column
// header tooltip so the cap is explained identically in both places.
const MAX_ROLE_EXPLANATION =
  "The token can act with up to this role. Your current role in each org is the actual ceiling. The token never grants permissions that are beyond your own user role.";

const CreateTokenSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    tokenName: z
      .string({ error: "You must enter a name" })
      .min(2, "Your name must be at least 2 characters long")
      .max(50, "Your name must be 50 characters or less"),
    // Optional — when no RBAC plugin is installed the UI hides the
    // dropdown and submits no roleId; the action passes that through
    // and createPersonalAccessToken just doesn't write a TokenRole.
    roleId: z.string().optional(),
    // Checked against the allowed range in the action.
    expiresAt: z.coerce.date({ error: "Choose when the token expires" }),
  }),
  z.object({
    action: z.literal("revoke"),
    tokenId: z.string(),
  }),
]);

export default function Page() {
  const { personalAccessTokens, roles, defaultRoleId, showMaxRole, expiryOptions } =
    useTypedLoaderData<RouteData["accountTokens"]>("accountTokens");
  const showConnectionType = hasConnectionTypes(personalAccessTokens);

  return (
    <PageContainer>
      <NavBar>
        <PageTitle title="Personal Access Tokens" />
        <PageAccessories>
          <WhenAgentUnavailable>
            <LinkButton
              LeadingIcon={BookOpenIcon}
              to={docsPath("management/overview#personal-access-token-pat")}
              variant="docs/small"
            >
              Personal Access Token docs
            </LinkButton>
          </WhenAgentUnavailable>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="primary/small">Create new token…</Button>
            </DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader>Create a Personal Access Token</DialogHeader>
              <CreatePersonalAccessToken
                roles={roles}
                defaultRoleId={defaultRoleId}
                expiryOptions={expiryOptions}
              />
            </DialogContent>
          </Dialog>
        </PageAccessories>
      </NavBar>

      <PageBody scrollable={false}>
        <div className="grid max-h-full grid-rows-1">
          <Table containerClassName="border-t-0">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Token</TableHeaderCell>
                {showConnectionType && <TableHeaderCell>Connection type</TableHeaderCell>}
                {showMaxRole && (
                  <TableHeaderCell tooltip={MAX_ROLE_EXPLANATION}>Maximum role</TableHeaderCell>
                )}
                <TableHeaderCell>Created</TableHeaderCell>
                <TableHeaderCell>Last accessed</TableHeaderCell>
                <TableHeaderCell>Expires</TableHeaderCell>
                <TableHeaderCell hiddenLabel>Delete</TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {personalAccessTokens.length > 0 ? (
                personalAccessTokens.map((personalAccessToken) => {
                  return (
                    <TableRow key={personalAccessToken.id} className="group">
                      <TableCell>
                        <span className="inline-flex items-center gap-1.5">
                          {personalAccessToken.name}
                          {personalAccessToken.blockedIn.length > 0 && (
                            <McpBlockedIndicator blockedIn={personalAccessToken.blockedIn} />
                          )}
                          {personalAccessToken.boundTo && (
                            <StaffGrantBadge boundTo={personalAccessToken.boundTo} />
                          )}
                        </span>
                      </TableCell>
                      <TableCell>{personalAccessToken.obfuscatedToken}</TableCell>
                      {showConnectionType && (
                        <TableCell>
                          {personalAccessToken.mcpClient ? (
                            <McpClientLabel client={personalAccessToken.mcpClient} />
                          ) : (
                            <span className="text-text-dimmed">-</span>
                          )}
                        </TableCell>
                      )}
                      {showMaxRole && <TableCell>{personalAccessToken.maxRole ?? "-"}</TableCell>}
                      <TableCell>
                        <DateTime date={personalAccessToken.createdAt} />
                      </TableCell>
                      <TableCell>
                        {personalAccessToken.lastAccessedAt ? (
                          <DateTime date={personalAccessToken.lastAccessedAt} />
                        ) : (
                          "Never"
                        )}
                      </TableCell>
                      <TableCell>
                        {personalAccessToken.expiresAt && personalAccessToken.isExpiringSoon ? (
                          <SimpleTooltip
                            button={
                              <span className="inline-flex items-center gap-1 text-warning">
                                <ExclamationTriangleIcon className="size-4 shrink-0" />
                                <span>
                                  Expires <DateTime date={personalAccessToken.expiresAt} />
                                </span>
                              </span>
                            }
                            content="To get a token with a later expiry, create a new one."
                          />
                        ) : personalAccessToken.expiresAt && personalAccessToken.isExpired ? (
                          <ExpiredLabel>
                            Expired <DateTime date={personalAccessToken.expiresAt} />
                          </ExpiredLabel>
                        ) : personalAccessToken.expiresAt ? (
                          <DateTime date={personalAccessToken.expiresAt} />
                        ) : personalAccessToken.idleTimeoutLabel !== null ? (
                          personalAccessToken.isExpired ? (
                            <ExpiredLabel>Expired (unused)</ExpiredLabel>
                          ) : (
                            `After ${personalAccessToken.idleTimeoutLabel} unused`
                          )
                        ) : (
                          "Never"
                        )}
                      </TableCell>
                      <TableCellMenu
                        isSticky
                        visibleButtons={<RevokePersonalAccessToken token={personalAccessToken} />}
                      />
                    </TableRow>
                  );
                })
              ) : (
                <TableBlankRow colSpan={6 + Number(showMaxRole) + Number(showConnectionType)}>
                  <Paragraph
                    variant="base/bright"
                    className="flex items-center justify-center py-8"
                  >
                    You have no Personal Access Tokens (that haven't been revoked).
                  </Paragraph>
                </TableBlankRow>
              )}
            </TableBody>
          </Table>
        </div>
      </PageBody>
    </PageContainer>
  );
}

type SystemRole = { id: string; name: string; description: string };

function McpClientLabel({
  client,
}: {
  client: Omit<NonNullable<ObfuscatedPersonalAccessToken["mcpClient"]>, "id">;
}) {
  return (
    <SimpleTooltip
      tabbable
      asChild
      button={
        <button type="button" className="cursor-default">
          <Badge variant="extra-small">MCP</Badge>
        </button>
      }
      content={
        <span className="flex items-center gap-1.5">
          <McpClientName client={client} />
          <span>· {mcpClientKindLabel(client.kind)}</span>
        </span>
      }
    />
  );
}

function McpBlockedIndicator({ blockedIn }: { blockedIn: string[] }) {
  const where = blockedIn.join(", ");
  const text = `Blocked in ${where}. This connection can't use MCP tools for ${
    blockedIn.length === 1 ? "that organization" : "those organizations"
  } until an admin unblocks it on the Access page.`;
  return (
    <SimpleTooltip
      tabbable
      button={
        <ExclamationTriangleIcon
          role="img"
          aria-label={text}
          className="size-3.5 shrink-0 text-warning"
        />
      }
      content={text}
      className="max-w-[260px]"
      disableHoverableContent
    />
  );
}

/** An expired token, styled like an expired API key: dimmed, with a warning icon. */
function ExpiredLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 text-text-dimmed">
      <ExclamationTriangleIcon className="size-4 shrink-0" />
      <span>{children}</span>
    </span>
  );
}

function CreatePersonalAccessToken({
  roles,
  defaultRoleId,
  expiryOptions,
}: {
  roles: SystemRole[];
  defaultRoleId: string;
  expiryOptions: {
    options: PersonalAccessTokenExpiryOption[];
    defaultDays: number;
    maxDays: number;
  };
}) {
  const fetcher = useFetcher<RouteData["accountTokensAction"]>("accountTokensAction");
  const lastSubmission = fetcher.data as any;
  const expiryPresets: ExpiryPreset[] = expiryOptions.options.map((option) => ({
    value: String(option.value),
    label: `In ${option.label}`,
    days: option.value,
  }));
  const [expiration, setExpiration] = useState(String(expiryOptions.defaultDays));
  const [expiryDate, setExpiryDate] = useState<Date | undefined>(() =>
    apiKeyExpiryDay(new Date(), expiryOptions.defaultDays)
  );

  const [form, { tokenName, expiresAt }] = useForm({
    id: "create-personal-access-token",
    // TODO: type this
    lastResult: lastSubmission as any,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: CreateTokenSchema });
    },
  });

  const token = lastSubmission?.payload?.token
    ? (lastSubmission?.payload?.token as CreatedPersonalAccessToken)
    : undefined;

  // With no RBAC plugin installed, rbac.allRoles returns []; hide the
  // dropdown entirely rather than showing an empty Select.
  // createPersonalAccessToken's roleId is optional, so omitting it
  // produces a working PAT with no explicit role attached (matches
  // pre-RBAC behaviour).
  const showRolePicker = roles.length > 0;
  const [selectedRoleId, setSelectedRoleId] = useState(defaultRoleId);

  return (
    <div className="max-w-full overflow-x-hidden">
      {token ? (
        <div className="flex flex-col gap-2 pt-3">
          <Label>Successfully generated a new token</Label>
          <Callout variant="success">
            Copy this access token and store it in a secure place - you will not be able to see it
            again.
          </Callout>
          <ClipboardField
            secure
            // 7-char "tr_pat_" prefix + 4 token chars, matching the tokens list display
            secureRevealStart={11}
            secureRevealEnd={4}
            value={token.token}
            variant={"secondary/medium"}
            icon={<ShieldExclamationIcon className="size-5 text-success" />}
            className="mt-3"
          />
          {token.expiresAt ? (
            <Paragraph variant="small">
              Expires <DateTime date={token.expiresAt} />
            </Paragraph>
          ) : null}
        </div>
      ) : (
        <fetcher.Form method="post" {...getFormProps(form)}>
          <input type="hidden" name="action" value="create" />
          {showRolePicker && <input type="hidden" name="roleId" value={selectedRoleId} />}
          <Fieldset className="mt-3">
            <InputGroup>
              <Label htmlFor={tokenName.id}>Name</Label>
              <Input
                {...getInputProps(tokenName, { type: "text" })}
                placeholder="Name your Personal Access Token"
                defaultValue=""
                icon={ShieldCheckIcon}
                autoComplete="off"
              />
              <Hint>
                This will help you to identify your token. Tokens called "cli" are automatically
                generated when you login with our CLI.
              </Hint>
              <FormError id={tokenName.errorId}>{tokenName.errors}</FormError>
            </InputGroup>

            {showRolePicker && (
              <InputGroup>
                <Label>Maximum role</Label>
                <Select<string, SystemRole>
                  value={selectedRoleId}
                  setValue={(v) => setSelectedRoleId(v)}
                  items={roles}
                  variant="tertiary/small"
                  dropdownIcon
                  text={(v) => roles.find((r) => r.id === v)?.name ?? "Select a role"}
                >
                  {(items) =>
                    items.map((role) => (
                      <SelectItem key={role.id} value={role.id}>
                        <span className="flex flex-col">
                          <span>{role.name}</span>
                          {role.description ? (
                            <span className="text-xs text-text-dimmed">{role.description}</span>
                          ) : null}
                        </span>
                      </SelectItem>
                    ))
                  }
                </Select>
                <Hint>{MAX_ROLE_EXPLANATION}</Hint>
              </InputGroup>
            )}

            <InputGroup>
              <Label htmlFor="personal-access-token-expiry">Expiration</Label>
              {expiryDate ? (
                <input
                  type="hidden"
                  name={expiresAt.name}
                  value={apiKeyExpiryTimestamp(expiryDate).toISOString()}
                />
              ) : null}
              <ExpiryDatePicker
                id="personal-access-token-expiry"
                presets={expiryPresets}
                maxDays={expiryOptions.maxDays}
                expiration={expiration}
                date={expiryDate}
                onChange={(nextExpiration, date) => {
                  setExpiration(nextExpiration);
                  setExpiryDate(date);
                }}
              />
              <Hint>
                The token stops working at the end of the chosen day, UTC. Create a new one to
                replace it.
              </Hint>
              <FormError id={expiresAt.errorId}>{expiresAt.errors}</FormError>
            </InputGroup>

            <FormButtons
              confirmButton={
                <Button type="submit" variant={"primary/small"}>
                  Create token
                </Button>
              }
              cancelButton={
                <DialogClose asChild>
                  <Button variant={"tertiary/small"}>Cancel</Button>
                </DialogClose>
              }
            />
          </Fieldset>
        </fetcher.Form>
      )}
    </div>
  );
}

function RevokePersonalAccessToken({
  token,
}: {
  token: Pick<ObfuscatedPersonalAccessToken, "id" | "name"> & { mcpClient: object | null };
}) {
  const lastSubmission = useActionData();

  const [form, _fields] = useForm({
    id: "revoke-personal-access-token",
    // TODO: type this
    lastResult: lastSubmission as any,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: CreateTokenSchema });
    },
  });

  return (
    <SimpleTooltip
      button={
        <Dialog>
          <DialogTrigger
            asChild
            className="size-6 rounded-sm p-1 text-error transition hover:bg-background-raised"
          >
            <TrashIcon className="size-3" />
          </DialogTrigger>
          <DialogContent className="max-w-md">
            <DialogHeader>Revoke Personal Access Token</DialogHeader>
            <div className="flex flex-col gap-3 pt-3">
              <Paragraph className="mb-1">
                Are you sure you want to revoke "{token.name}"? This can't be reversed.
              </Paragraph>
              {token.mcpClient ? (
                <Paragraph className="mb-1">
                  This revokes this connection only. Other connections the same MCP client has on
                  your account keep working; each is listed separately.
                </Paragraph>
              ) : null}
              <FormButtons
                confirmButton={
                  <Form method="post" {...getFormProps(form)}>
                    <input type="hidden" name="action" value="revoke" />
                    <input type="hidden" name="tokenId" value={token.id} />
                    <Button type="submit" variant="danger/medium">
                      Revoke token
                    </Button>
                  </Form>
                }
                cancelButton={
                  <DialogClose asChild>
                    <Button variant={"tertiary/medium"}>Cancel</Button>
                  </DialogClose>
                }
              />
            </div>
          </DialogContent>
        </Dialog>
      }
      content="Revoke token…"
      side="left"
      disableHoverableContent
    />
  );
}

/** A token bound to a staff access grant also calls the admin API under it, until the grant ends. */
function StaffGrantBadge({ boundTo }: { boundTo: { scopeLabel: string; expiresAt: Date } }) {
  return (
    <SimpleTooltip
      button={
        <Badge
          variant="extra-small"
          className="block max-w-[14rem] truncate leading-[14px] text-warning"
        >
          Bound to {boundTo.scopeLabel}
        </Badge>
      }
      content={
        <span>
          Bound to your staff access grant for {boundTo.scopeLabel}. Until the grant ends (
          <DateTime date={boundTo.expiresAt} />) this token also calls the admin API the grant
          allows. Unbind it on the Staff access page.
        </span>
      }
    />
  );
}
