# Specification: Overtime (OT) Request Status Badge & Approval Integration

This document defines the specification and implementation standards for displaying, badge-styling, and calculating **Overtime Requests (`overtime_request`)** within Attendance Approval and Cutoff modules.

---

## 1. Overview & Business Objectives

When employees render overtime, they submit an overtime request (`overtime_request`) with a specified duration and purpose. During attendance approval:
1. **Immediate Visual Indicator**: Approvers must see an explicit **OT Badge** indicating whether an overtime request exists for that date and what its status is (`Pending`, `Approved`, `Rejected`).
2. **Prevent Premature Auto-Crediting**: If an OT request is **Pending** or **Rejected**, the system must **not** automatically calculate or credit overtime minutes into approval records.
3. **Automatic Crediting Upon Approval**: If the OT request is **Approved**, the system automatically calculates overtime minutes based on actual clock-out time past scheduled shift departure, capped at the requested duration.
4. **Queue Ingestion**: Dates with **`OT: Pending`** requests must be flagged as requiring review under the **"Pending Action"** filter.

---

## 2. Database Schema (`overtime_request`)

The `overtime_request` collection in Directus / MySQL contains:

| Field | Type | Description |
| :--- | :--- | :--- |
| `overtime_id` | `INT / PK` | Primary key of the overtime request |
| `user_id` | `INT` | Employee user ID |
| `department_id` | `INT` | Department ID |
| `request_date` | `DATE` | Calendar date of requested overtime (`YYYY-MM-DD`) |
| `sched_timeout` | `DATETIME / TIME` | Scheduled shift departure time |
| `ot_from` | `TIME / DATETIME` | Overtime start time |
| `ot_to` | `TIME / DATETIME` | Overtime end time |
| `duration_minutes` | `INT` | Requested overtime length in minutes |
| `purpose` | `TEXT` | Reason/justification for overtime work |
| `status` | `VARCHAR` | `'pending'` \| `'approved'` \| `'rejected'` |
| `approver_id` | `INT` | Approving user ID |
| `approved_at` | `DATETIME` | Timestamp of approval |

---

## 3. Backend / API Query Pattern

Query the overtime requests for the employee across the cutoff date range:

```javascript
export const fetchOvertimeRequestsByEmployeeRange = async (employeeId, dateFrom, dateTo) => {
  const params = new URLSearchParams();
  params.set("limit", "-1");
  params.set("filter[user_id][_eq]", String(employeeId));
  params.set("filter[request_date][_between]", `${dateFrom},${dateTo}`);

  const { data } = await api.get(`/items/overtime_request?${params.toString()}`);
  return data?.data ?? [];
};
```

Map overtime requests by calendar date (`YYYY-MM-DD`):

```javascript
const otByDate = new Map();
for (const ot of overtimes || []) {
  const dt = String(ot.request_date || "").slice(0, 10);
  if (dt) otByDate.set(dt, ot);
}
```

---

## 4. Overtime Calculation Rules

Overtime minutes are calculated based on the employee's clock-out time, scheduled departure, and the OT request status:

```typescript
let overtime_minutes = 0;
const isOtApproved = otReq && String(otReq.status || "").toLowerCase() === "approved";

if (timeOut && timeOut.isAfter(workEnd) && isOtApproved) {
  // Excess minutes worked beyond scheduled shift end
  const excessOut = timeOut.diff(workEnd, "minute");

  // Determine cap from request duration
  let otDurationCap = Number(otReq.duration_minutes ?? otReq.duration ?? 0);
  if (otDurationCap <= 0 && otReq.ot_from && otReq.ot_to) {
    const otStart = dayjs(`${dateYmd} ${otReq.ot_from}`);
    const otEnd = dayjs(`${dateYmd} ${otReq.ot_to}`);
    if (otStart.isValid() && otEnd.isValid() && otEnd.isAfter(otStart)) {
      otDurationCap = otEnd.diff(otStart, "minute");
    }
  }

  // Credit the lesser of actual excess minutes or approved request cap
  overtime_minutes = Math.min(excessOut, otDurationCap > 0 ? otDurationCap : excessOut);
}
```

> [!IMPORTANT]
> - If `otReq.status === 'pending'`, `overtime_minutes` evaluates to `0`. The manager can still override the value manually in the **Over** input if needed.
> - Once approved, clicking **Recompute** computes and fills the credit automatically.

---

## 5. UI Badge Presentation & Filtering

### 5.1 Badge Template

Rendered in the header of each daily card or table row:

```html
<!-- Overtime Request Pill Badge -->
<span
  v-if="r.otReq"
  class="pill"
  :class="{
    'pill-success': String(r.otReq.status || '').toLowerCase() === 'approved',
    'pill-warning': String(r.otReq.status || '').toLowerCase() === 'pending',
    'pill-danger': String(r.otReq.status || '').toLowerCase() === 'rejected'
  }"
  :title="r.otReq.purpose ? `Purpose: ${r.otReq.purpose}` : undefined"
>
  OT: {{ r.otReq.status || 'Pending' }}
  <template v-if="r.otReq.duration_minutes">
    ({{ r.otReq.duration_minutes }}m)
  </template>
</span>
```

### 5.2 CSS Styles

```css
.pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.4;
  letter-spacing: 0.2px;
}

/* Pending: Amber / Warning */
.pill-warning {
  background-color: #fef3c7;
  color: #92400e;
  border: 1px solid #fde68a;
}

/* Approved: Green / Success */
.pill-success {
  background-color: #dcfce7;
  color: #166534;
  border: 1px solid #bbf7d0;
}

/* Rejected: Red / Danger */
.pill-danger {
  background-color: #fee2e2;
  color: #991b1b;
  border: 1px solid #fecaca;
}
```

---

## 6. Integration with "Pending Action" Filter

Days with pending overtime requests must be included when filtering for pending actions:

```javascript
function isRowPendingAction(r) {
  const isLogPending = r.log_approve_status === "pending";
  const isOtPending = Boolean(r.otReq && String(r.otReq.status || "").toLowerCase() === "pending");
  return isLogPending || r.isMissing || isOtPending;
}

// Counter for toolbar
const pendingActionCount = computed(() =>
  (allDateRows.value || []).filter(isRowPendingAction).length
);

// Filtered rows
const dateRows = computed(() => {
  const rows = allDateRows.value || [];
  if (cardFilter.value === "pending") {
    return rows.filter(isRowPendingAction);
  }
  return rows;
});
```

---

## 7. Status & Badge Reference Matrix

| Request State | Badge Appearance | Tooltip / Details | Auto-Credited In "Over" Input? | Included in Pending Action? |
| :--- | :--- | :--- | :---: | :---: |
| **Pending** | `OT: Pending (120m)` (Amber) | Shows `purpose` | **No** (Defaults to 0, editable) | **Yes** |
| **Approved** | `OT: Approved (120m)` (Green) | Shows `purpose` | **Yes** (Capped to duration) | Only if attendance log is unapproved |
| **Rejected** | `OT: Rejected (120m)` (Red) | Shows `purpose` | **No** (0m) | No |
| **None** | *No badge displayed* | — | No OT computed | Depending on attendance log |
