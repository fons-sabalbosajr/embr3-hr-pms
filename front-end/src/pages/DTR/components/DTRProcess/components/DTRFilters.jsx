import React, { useMemo } from "react";
import { Select, Input, Grid, Modal, DatePicker, Button, Tooltip, Tag } from "antd";
import {
  DatabaseOutlined,
  CalendarOutlined,
  SearchOutlined,
  IdcardOutlined,
  ApartmentOutlined,
  ClearOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
const { useBreakpoint } = Grid;
const { RangePicker } = DatePicker;

/**
 * The Process DTR filter bar — a single row.
 *
 * Every control sits on one line, in the order the work happens: pick the
 * biometric records, narrow the dates inside them, then narrow the employee
 * list. The row does not wrap on a desktop; when the window is too narrow to
 * hold it, it scrolls sideways instead, so the controls keep their positions
 * rather than reflowing into a different arrangement at every width.
 *
 * Each control carries an icon and a tooltip rather than a heading above it —
 * a stacked label is what forced the previous two-row layout. The icon stays
 * visible once a value is chosen, which is the job the label was doing.
 */

/** One control in the row: icon, then the input, with a tooltip naming it. */
const Field = ({ title, icon, children, grow, width }) => (
  <Tooltip title={title} mouseEnterDelay={0.4}>
    <div
      className="dtrf__field"
      style={grow ? { flex: "1 1 240px", minWidth: 190 } : { width, flex: "0 0 auto" }}
    >
      <span className="dtrf__icon" aria-hidden="true">
        {icon}
      </span>
      {children}
    </div>
  </Tooltip>
);

const DTRFilters = ({
  selectedDtrRecord,
  setSelectedDtrRecord,
  dtrRecords,
  searchText,
  setSearchText,
  empTypeFilter,
  setEmpTypeFilter,
  empTypeOptions,
  sectionOrUnitFilter,
  setSectionOrUnitFilter,
  sectionOrUnitOptions,
  dtrLogsLoading,
  dateRangeFilter,
  setDateRangeFilter,
  selectedRecord,
  // How many employees the filters currently leave visible, out of how many.
  // Without this an over-narrow filter reads exactly like "no data".
  filteredCount,
  totalCount,
}) => {
  const screens = useBreakpoint();
  const isMobile = !screens.md;

  // Resolve a dropdown value to an effective record with date range
  const resolveValue = (val) => {
    if (!val) return null;
    if (val.includes("||")) {
      const [containerName, childStart, childEnd] = val.split("||");
      const parent = dtrRecords.find((r) => r.DTR_Record_Name === containerName);
      if (!parent) return null;
      return { ...parent, DTR_Cut_Off: { start: childStart, end: childEnd } };
    }
    return dtrRecords.find((r) => r.DTR_Record_Name === val) || null;
  };

  // Multi-select handler — validates date ranges are the same
  const handleRecordChange = (values) => {
    if (!values || values.length <= 1) {
      setSelectedDtrRecord(values || []);
      return;
    }
    // Validate all selected records share the same date range
    const selectedRecords = values.map((v) => resolveValue(v)).filter(Boolean);

    if (selectedRecords.length < 2) {
      setSelectedDtrRecord(values);
      return;
    }

    const normalize = (d) => {
      if (!d) return "";
      return new Date(d).toISOString().split("T")[0];
    };

    const firstStart = normalize(selectedRecords[0]?.DTR_Cut_Off?.start);
    const firstEnd = normalize(selectedRecords[0]?.DTR_Cut_Off?.end);

    const allSameRange = selectedRecords.every((rec) => {
      const s = normalize(rec?.DTR_Cut_Off?.start);
      const e = normalize(rec?.DTR_Cut_Off?.end);
      return s === firstStart && e === firstEnd;
    });

    if (!allSameRange) {
      Modal.warning({
        title: "Cannot merge biometric data",
        content:
          "The selected biometric records have different date ranges. You can only multi-select records with the same cut-off period to merge their time records.",
        okText: "OK",
      });
      return;
    }

    setSelectedDtrRecord(values);
  };

  // Build dropdown options: containers show their child periods as sub-options
  const dtrOptions = useMemo(() => {
    const sorted = [...dtrRecords].sort((a, b) => {
      const aStart = a.DTR_Cut_Off?.start ? new Date(a.DTR_Cut_Off.start).getTime() : 0;
      const bStart = b.DTR_Cut_Off?.start ? new Date(b.DTR_Cut_Off.start).getTime() : 0;
      return bStart - aStart;
    });

    const opts = [];
    sorted.forEach((rec) => {
      const isContainer = rec.isContainer || rec.childPeriods?.length;
      // Containers: hidden unless explicitly set to visible
      if (isContainer && rec.hiddenFromDropdown !== false) return;
      // Non-containers: visible unless explicitly set to hidden
      if (!isContainer && rec.hiddenFromDropdown === true) return;
      opts.push({ label: rec.DTR_Record_Name, value: rec.DTR_Record_Name });
    });
    return opts;
  }, [dtrRecords]);

  // Only the three list filters count here. The cut-off and the date range
  // choose WHICH DATA is loaded rather than narrowing the list, so clearing
  // them from a "clear filters" button would throw away the user's work.
  const activeFilterCount =
    (searchText ? 1 : 0) + (empTypeFilter ? 1 : 0) + (sectionOrUnitFilter ? 1 : 0);

  const clearListFilters = () => {
    setSearchText("");
    setEmpTypeFilter("");
    setSectionOrUnitFilter("");
  };

  const hasCounts = Number.isFinite(filteredCount) && Number.isFinite(totalCount);

  return (
    <div className="dtrf">
      <Field
        title="Biometric cut-off records to load"
        icon={<DatabaseOutlined />}
        grow
      >
        <Select
          placeholder="Biometrics cut-off"
          style={{ width: "100%" }}
          mode="multiple"
          maxTagCount={1}
          maxTagTextLength={14}
          value={selectedDtrRecord}
          onChange={handleRecordChange}
          loading={dtrLogsLoading}
          options={dtrOptions}
          allowClear
        />
      </Field>

      <Field
        title="Limit to a date range inside the cut-off"
        icon={<CalendarOutlined />}
        width={isMobile ? "100%" : 230}
      >
        <RangePicker
          style={{ width: "100%" }}
          value={dateRangeFilter}
          onChange={(dates) => setDateRangeFilter(dates)}
          allowClear
          disabled={!selectedRecord}
          placeholder={["Start", "End"]}
          disabledDate={(current) => {
            if (!selectedRecord?.DTR_Cut_Off) return false;
            const start = dayjs(selectedRecord.DTR_Cut_Off.start).startOf("day");
            const end = dayjs(selectedRecord.DTR_Cut_Off.end).endOf("day");
            return current.isBefore(start, "day") || current.isAfter(end, "day");
          }}
        />
      </Field>

      <span className="dtrf__divider" aria-hidden="true" />

      <Field
        title="Search name, employee no., ID, section or division"
        icon={<SearchOutlined />}
        grow
      >
        <Input
          placeholder="Search employee"
          allowClear
          // Applied as it is typed; the old Search box's magnifier button
          // promised a submit step that never existed.
          onChange={(e) => setSearchText(e.target.value)}
          value={searchText}
        />
      </Field>

      <Field
        title="Filter by employee type"
        icon={<IdcardOutlined />}
        width={isMobile ? "100%" : 160}
      >
        <Select
          placeholder="All types"
          allowClear
          options={empTypeOptions}
          style={{ width: "100%" }}
          onChange={(value) => setEmpTypeFilter(value || "")}
          // `|| undefined` matters: the empty string this filter is reset to is
          // a real value to antd, so passing it bare left the control blank
          // with its placeholder suppressed — the filter looked set to
          // something unnamed rather than cleared.
          value={empTypeFilter || undefined}
        />
      </Field>

      <Field
        title="Filter by section or unit"
        icon={<ApartmentOutlined />}
        width={isMobile ? "100%" : 200}
      >
        <Select
          placeholder="All sections"
          allowClear
          showSearch
          options={sectionOrUnitOptions || []}
          style={{ width: "100%" }}
          onChange={(value) => setSectionOrUnitFilter(value || "")}
          value={sectionOrUnitFilter || undefined}
          filterOption={(input, opt) =>
            (opt?.label || "").toLowerCase().includes(input.toLowerCase())
          }
        />
      </Field>

      {hasCounts && (
        <Tooltip
          title={
            activeFilterCount
              ? "Employees matching the current filters, out of everyone loaded"
              : "Employees loaded"
          }
        >
          <Tag
            className="dtrf__count"
            color={activeFilterCount && filteredCount === 0 ? "error" : "default"}
          >
            {activeFilterCount ? `${filteredCount}/${totalCount}` : totalCount}
          </Tag>
        </Tooltip>
      )}

      <Tooltip title={activeFilterCount ? "Clear the employee filters" : "No filters to clear"}>
        {/* Wrapped so the tooltip still shows while the button is disabled. */}
        <span className="dtrf__clear">
          <Button
            icon={<ClearOutlined />}
            onClick={clearListFilters}
            disabled={!activeFilterCount}
          />
        </span>
      </Tooltip>
    </div>
  );
};

export default DTRFilters;
