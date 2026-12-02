# Topic: Property hierarchy

## STORY-007: Owner sets up the property from scratch

**Type**: medium
**Topic**: property-hierarchy
**Persona**: Sari, owner, has three buildings: "Melati", "Anggrek", "Kenanga", each with 4 rooms.
**Goal**: Model the property so rooms can be rented out.
**Preconditions**: Workspace exists with no locations.
**Ideal path**: 3 steps — one screen that creates a building and its rooms together would match how owners think ("this building has 4 rooms"). Today it is 1 + 3 + 12 steps through three separate pages.
**Alternate paths**: none found

### Steps
1. Sidebar "Locations" → "No locations yet" → "Add location" → "Name" `e.g. Main property` → Save.
2. Sidebar "Buildings" → "Add building" → "Select location" (combobox of locations) + "Name" (`e.g. Building A`) → Save.
3. Sidebar "Rooms" → "Add room" → "Name" (`e.g. A-101`), "Building", "Capacity", "Monthly rent (IDR)", "Status" → Save.
4. Repeat step 3 eleven more times for the remaining rooms.

### Variations
- A second location (e.g. a second street address) repeats steps 1–3 entirely.
- A room can be created before its building exists? No — "Building *" is required.

### Edge Cases
- With 12 rooms this is 15 form submissions and 15 page navigations before the first renter can exist.

## STORY-008: Owner deletes a location that still has buildings

**Type**: short
**Topic**: property-hierarchy
**Persona**: Sari, cleaning up a location she created by mistake.
**Goal**: Remove "Rumah Lama" after new buildings were placed under it.
**Preconditions**: One location with 2 buildings and 5 rooms.
**Ideal path**: 3 steps — the delete action reports the block and offers a way forward (delete children, or move them).
**Alternate paths**: none found

### Steps
1. "Locations" → row menu "Delete" on "Rumah Lama".
2. `toast.error` "Cannot delete location" with description `Location "Rumah Lama" still has buildings and cannot be removed.`
3. Dead end: no link to the buildings that block it, so she must remember which page holds them.

### Variations
- Empty location: delete succeeds after a `toast.success`.

### Edge Cases
- No confirmation dialog is shown for delete at all (`deleteLocation` runs straight from the button), so an accidental click on an empty location deletes it immediately.

## STORY-009: Son adds a room to the right building

**Type**: short
**Topic**: property-hierarchy
**Persona**: Budi, admin, owner of the daily operations.
**Goal**: Add room "Melati-5" to building "Melati" and set its rent to 850000.
**Preconditions**: Two buildings exist, both with similar names.
**Ideal path**: 3 steps — from the building row, "Add room" pre-filled, since building is the only thing he must not get wrong.
**Alternate paths**: "Buildings" list → row "Details" shows room count, but there is no per-building "Add room" shortcut; he must go to Rooms and pick the building in a combobox.

### Steps
1. Sidebar "Rooms" → "Add room".
2. Fill "Name", then "Building" combobox (shows building names, filterable).
3. "Capacity", "Monthly rent (IDR)", "Status" → Save.

### Variations
- Filtering Rooms by location first narrows the list but does not change the building options in the dialog.

### Edge Cases
- Duplicate room name inside one building is rejected by the DB constraint and surfaces as a raw error string in the dialog.

## STORY-010: Owner checks which rooms are free tonight

**Type**: short
**Topic**: property-hierarchy
**Persona**: Sari, talking to a prospective renter on the phone.
**Goal**: Count vacant rooms quickly.
**Preconditions**: 12 rooms, mixed statuses.
**Ideal path**: 2 steps — "Rooms" filtered to status Available, plus a count.
**Alternate paths**: Dashboard occupancy card shows the percentage and `occupied/total`, so the vacancy answer is derivable there but not per room.

### Steps
1. Sidebar "Rooms".
2. Open the filter bar, pick "Status" = "Available".
3. Read the filtered list.

### Variations
- Dashboard answers with a percentage only, so she still needs Rooms for the names.

### Edge Cases
- Rooms filtered to empty show the filtered-empty copy "No rooms match your filters" with a clear-filters action.

## STORY-011: Owner puts a room under maintenance

**Type**: short
**Topic**: property-hierarchy
**Persona**: Sari, the water heater broke in "Anggrek-2".
**Goal**: Stop anyone renting it this month.
**Preconditions**: Room is `available` (no active contract).
**Ideal path**: 2 steps — status is a first-class control on the row, since it changes minute to minute.
**Alternate paths**: Edit dialog "Edit room" → "Status" field → Save.

### Steps
1. "Rooms" → find "Anggrek-2" via search.
2. Row "Edit" → change "Status" to "Maintenance" → Save.

### Variations
- If the room is `occupied`, changing the status fights the contract invariant; the DB/guardrail decision is not visible in the UI copy.

### Edge Cases
- Status is also a column, so the change is visible immediately after the list refresh.

## STORY-012: Owner reorders the hierarchy after merging two properties

**Type**: medium
**Topic**: property-hierarchy
**Persona**: Sari, sells one location and moves its rooms into another.
**Goal**: Move 4 rooms from "Rumah Lama" to "Melati".
**Preconditions**: Rooms have no active contracts.
**Ideal path**: 2 steps per room — edit room, pick the new building. There is no bulk move.
**Alternate paths**: none found

### Steps
1. "Rooms" filtered by location "Rumah Lama".
2. Open "Edit room" for each room, change "Building" to a building under the other location → Save.
3. Repeat 4 times, then delete the empty location.

### Variations
- A room with an active contract: the building change would move an occupied room across locations; the UI gives no warning.

### Edge Cases
- Location is not a direct field of a room; it is implied by the building, so moving a room silently changes its location filters too.
