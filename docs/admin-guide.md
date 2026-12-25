# Admin editor guide

How to keep the campus map up to date with the admin editor (`/admin`). No programming
needed. Every change is saved to the live map as soon as you make it, so take a backup
first (see [Backups](#9-backups)).

**One rule to remember:** after you add anything, **reload the page** (F5) before you
look for it. New shapes don't show on the editor map, and can't be clicked, edited or
deleted, until you reload. They are saved straight away.

## 1. Logging in and out

1. Open the public map (`/`).
2. Click the menu button at the top right, then **Login** at the bottom of the menu.
3. Type the admin password and click **Login**.
4. The editor opens and shows "Logged in."

![The Admin login box on the public map, with the Admin password field and the Login button](images/admin-login.png)

To log out, click **Logout** in the red bar at the top. You go back to the public map,
which shows "Logged out." If you open `/admin` while logged out, you are sent to the map
with "Please log in."

## 2. The editor's layout

![The editor with the menu open on the right and the drawing toolbar at the top left](images/admin-editor-menu.png)

**Drawing toolbar** (top left). Hover a button to see its name:

- **Draw a polyline**: draws a walkway.
- **Draw a polygon**: draws a building.
- **Draw a marker**: places an entrance.
- **Edit layers**: move corners and markers.
- **Delete layers**: delete features one at a time.

**Menu** (button at the top right): **Fit to campus**, **Audit Connectivity**,
**Download GeoJSON**, **Erase walkways (polygon)**, **Bulk select walkways**,
**Delete selected**, **Tips & shortcuts** and more. Press Esc or **Close** to shut it.

**Keyboard shortcuts** (from **Tips & shortcuts**). They work whenever you aren't typing
in a box:

| Key | Draws |
|---|---|
| B | building |
| E | entrance |
| S | stairwell |
| R | room |
| W | walkway |
| P | parking |

**X** turns walkway edit mode on and off. While it is on, the cursor is a crosshair and
dragging a box selects walkways (see [Deleting features](#7-deleting-features)). Press X
again to go back to normal.

Parking can only be drawn with the P key; the toolbar polygon always makes a building.

## 3. Adding a building and its entrances

### The building

1. Press **B**.
2. Click each corner of the building on the map.
3. Click the first corner again to finish.
4. Type the name when asked ("Building name:") and click OK.
5. Type the short code when asked, for example `HU`, and click OK. Use capitals.
6. Reload the page.
7. Click the building. The **Edit Building** panel opens below the map.
8. Type the **Building Number**, check the other fields, and click **Save Changes**.

![The Edit Building panel below the map, with Display Name, Building Prefix (Code) and Building Number filled in](images/admin-edit-building.png)

### Its entrances

Directions to a building end at one of its entrances (the one with the shortest route).
A building with no entrance gets directions to its middle instead, which may come from
the wrong side. Add an entrance at every door people use.

1. Press **E**.
2. Click the building's edge where the door is.
3. The editor suggests a name such as `GH-N1` (short code, side of the building, number).
   Click OK to accept it, or type another.
4. Reload the page. The entrance shows as **IN**.

The entrance is linked to the nearest building automatically. Then draw a walkway to it
(step 5), or directions can't reach it.

![A new building with its entrance (IN) joined to the walkways by a new walkway, and a new parking lot to the right](images/admin-new-building.png)

## 4. Adding parking

1. Press **P**.
2. Click each corner of the lot, then click the first corner again.
3. Type the lot code, for example `P2`, and click OK.
4. Reload the page.

## 5. Drawing walkways

Directions only follow walkways that join the rest of the network. A walkway that touches
nothing can't be used.

1. Press **W**.
2. Click the start point **on** an entrance or an existing walkway. A click within about
   3 metres snaps onto it.
3. Click at each bend.
4. Finish **on** another walkway or entrance, then click that last point a second time.
5. Type a name if you want one (optional) and click OK.
6. Reload the page, then run **Audit Connectivity** (step 8) to check it joined up.

Each straight piece between bends is saved as its own walkway segment.

## 6. Moving, reshaping and renaming

**Move a corner or an entrance**

1. Click **Edit layers**. Square handles appear on every corner.
2. Drag a corner handle, or drag an entrance marker. The faint handle in the middle of
   each side adds a new corner when dragged.
3. Click **Save**, or **Cancel** to undo everything since step 1.

![Edit layers mode with square handles on every corner and the Save and Cancel buttons](images/admin-edit-layers.png)

- To move a whole building, drag each corner. Dragging the inside of the shape does
  nothing.
- Where a walkway ends on an entrance, the walkway's handle sits on top of the entrance.
  Dragging it moves the walkway end, not the entrance. To move such an entrance, delete
  it, add a new one, and draw the walkway to it again.

**Curve a walkway**: click the walkway (not in Edit layers). A red dot appears at its
middle. Drag the dot to bend it. It saves when you let go.

**Rename a building or parking lot**: click it, change **Display Name** (or the code or
number) in the panel below the map, and click **Save Changes**.

**Rename an entrance or walkway**: there is no rename control. Delete it and add it
again with the right name.

## 7. Deleting features

Deletes can't be undone once saved. Download a backup first.

**One at a time**

1. Click **Delete layers**.
2. Click each feature to delete. It disappears.
3. Click **Save** to delete them for good, or **Cancel** to bring them back.

Never click **Clear All** ("Clear all layers"): it removes every feature on the map. Deleting a building
does not delete its entrances; delete those too.

**Many walkways with a box**

1. Open the menu and click **Bulk select walkways**, then OK on the message.
2. Drag a box over the walkways. Any walkway mostly inside the box is selected and drawn
   thicker.
3. Press **Delete** (or use **Delete selected** in the menu).
4. Check the count in "Delete 2 walkway segments? This cannot be undone." and click OK.
5. Press **X** to leave walkway edit mode.

![A selection box dragged over two walkways below a building](images/admin-bulk-select.png)

**Walkways inside a drawn area (polygon erase)**

1. Open the menu and click **Erase walkways (polygon)**.
2. Click points around the walkways, then click the first point again.
3. Check the count and click OK. Only walkways completely inside the area are deleted.
   If none are, you see "Nothing inside that area".

## 8. The network audit

1. Open the menu and click **Audit Connectivity**.
2. A message says how many "islands" it found: pieces of walkway not joined to the main
   network.
3. Look at the map:
   - **Red dashed lines** are the islands. Directions can't use them.
   - **Red dots with a yellow ring** mark the nearest point on the main network to an
     island that is more than 3 metres away. Click one to see the gap, for example
     "Gap Detected: 8.47m from main network."

![The audit result over the whole campus: red dashed walkways and red dots with yellow rings](images/admin-audit.png)

To fix an island, either draw a walkway from its end to the main network (step 5), or
delete it if it isn't needed (step 7). Reload and run the audit again; the count should
drop.

The campus data already contains some islands, such as rows in the parking lots and a
trail. Note the count before you start editing and check it hasn't gone up when you
finish. The markings stay until you reload the page.

## 9. Backups

**From the editor**

1. Open the menu and click **Download GeoJSON**.
2. Two files download: `features.json` (buildings, entrances, parking) and
   `walkways.json`. If the browser asks to allow multiple downloads, allow it.
3. Keep both files together somewhere safe, named with the date.

**Automatic weekly backup**

Every Monday a GitHub workflow saves the same two files from the live site. To get one:

1. Open the repository on GitHub and go to the **Actions** tab.
2. Select **Weekly backup** and pick a run.
3. Download its `campus-data-<date>` artifact. Copies are kept for 90 days.

Neither backup includes bug reports. Restoring a backup needs a developer; the steps are
in the README under **Backup and restore**.

## 10. Fixing common data problems

**A typo in a name**

1. Click the building or parking lot.
2. Fix **Display Name** in the panel below the map and click **Save Changes**.
3. For an entrance, delete it and add it again with the right name.

**A missing short code**

1. Click the building.
2. Type the code in **Building Prefix (Code)** and click **Save Changes**.
3. Entrances added earlier keep their old names. Delete and re-add them if you want
   names that use the new code.

**A building with no entrance**

Look for buildings with no **IN** marker on their edge. Add one at each door (step 3),
then draw a walkway to it (step 5).

**A stray walkway piece that doesn't connect**

Run **Audit Connectivity**. Connect the red dashed piece to the network or delete it
(step 8).

**An entrance far from any walkway**

1. On the public map, type the entrance's name (for example `GH-S1`) in **Start** and
   any building in **Destination**, then click **Search**.
2. The start line shows "(snapped 13 m)" or similar: how far the entrance is from the
   nearest walkway.
3. If it's more than a metre or two, draw a walkway from the entrance to the nearest
   path (step 5). Search again; it should show "(snapped 0 m)".
