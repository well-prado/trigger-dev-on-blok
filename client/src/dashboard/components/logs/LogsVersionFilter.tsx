// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/logs/LogsVersionFilter.tsx.
import * as Ariakit from "@ariakit/react";
import { AppliedFilter } from "~/components/primitives/AppliedFilter";
import { SelectTrigger } from "~/components/primitives/Select";
import { VersionsDropdown, filterIcon } from "~/components/runs/v3/RunFilters";
import { FilterMenuProvider, appliedSummary } from "~/components/runs/v3/SharedFilters";
import { useSearchParams } from "~/hooks/useSearchParam";

const shortcut = { key: "v" };

export function LogsVersionFilter() {
  const { values, del } = useSearchParams();
  const selectedVersions = values("versions");

  if (selectedVersions.length === 0 || selectedVersions.every((v) => v === "")) {
    return (
      <FilterMenuProvider>
        {(search, setSearch) => (
          <VersionsDropdown
            trigger={
              <SelectTrigger
                icon={filterIcon("versions")}
                variant="secondary/small"
                shortcut={shortcut}
                tooltipTitle="Filter by version"
                className="pl-1.5"
              >
                <span className="ml-1">Versions</span>
              </SelectTrigger>
            }
            searchValue={search}
            clearSearchValue={() => setSearch("")}
          />
        )}
      </FilterMenuProvider>
    );
  }

  return (
    <FilterMenuProvider>
      {(search, setSearch) => (
        <VersionsDropdown
          trigger={
            <Ariakit.Select render={<div className="group cursor-pointer focus-custom" />}>
              <AppliedFilter
                label="Versions"
                icon={filterIcon("versions")}
                value={appliedSummary(selectedVersions)}
                onRemove={() => del(["versions", "cursor", "direction"])}
                variant="secondary/small"
              />
            </Ariakit.Select>
          }
          searchValue={search}
          clearSearchValue={() => setSearch("")}
        />
      )}
    </FilterMenuProvider>
  );
}
