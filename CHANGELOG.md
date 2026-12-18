# Changelog

What changed in each release. Written for someone deciding whether
to update, not for the next developer - the commit log is that.

## v0.10.1 - 2026-12-18

### Features

- mark a paint value Studio fills in with what it follows, from the rule the map draws by (#49)
- set any paint property of a layer in a table built from the style spec, checked by its validator (#49)

### Fixes

- sign the whole macOS app ad-hoc, so macOS no longer calls a downloaded copy damaged
- open the file Studio was launched with on macOS instead of aborting before setup
- record a typed paint value, measured against the recorded paint and not the preview (#49)
- name the source in a slow tile's message, so a log with two sources says which was slow (#46)
- keep the camera when a newly opened source already covers the view, closes #45
- stop text selection from spreading over the whole window, keeping it for fields, code, notes, facts and feature properties

### Documentation

- record a property change as one undo step (Q77) and keep the values Studio fills in as defaults (Q78) (#49)
- set any style property from a table built from the style spec, with helpers by type (Q75), and its three open questions
- link VPL operations to the new reference at versatiles.org/versatiles-rs/vpl

### Tests

- set a paint value in the property table, and keep it through a save and a reopen (#49)

### Chores

- update versatiles to 5.18.1, the style spec to 27.6.0 and compatible dependencies

## v0.10.0 - 2026-12-14

### Features

- draw contour lines as a topographic map does, with thicker major lines and their heights
- list what versatiles-rs warns about among the problems, such as the rows it skips in a CSV
- set the contour lines of dem_contour by zoom level in a dialog
- let one of two sources be switched off, so the other can be looked at alone
- insert a copy of a VPL file or of another pipeline in the project as a source
- combine a pipeline with another source from the operation menu, and take it apart again
- put the sources of a stack or merge in order, and remove one with everything in it
- round the boundaries, say why a layer has no values, and take numbers that mean none (#44)
- keep the boundaries and colours set by hand, and record them before saving (#44)
- colour a layer by a value, in classes or a smooth gradient, closes #44
- offer to build an image's lower zoom levels from its detailed ones, and show the pipeline that runs
- ask for crs and bounds when an opened image does not say where it is, closes #38
- copy the map location as z/lng/lat and read it back in the search field
- recognise decimal commas in a CSV's coordinates, closes #32
- edit dem_slope's ramp in degrees or percent in the ramp dialog, closes #36
- rework the expression helper's layout, with values beside the properties, a property filter and a line saying what a chip does
- list operators and functions in the expression helper, closes #31

### Fixes

- stop offering pieces of a GeoJSON file as property names, by reading only delimited files for their columns
- report the layers of a source that has no tile in its middle, such as contour lines or scattered places
- offer what fits the tiles at each place in a pipeline, which dem_contour changes from images to vector tiles
- keep "read again" in place in the colour panel, whatever the sentence beside it says
- put the cursor in a picker's filter when it is opened with the keyboard
- draw the sources of an operation whole again, not cut to one line
- keep a switched-off operation switched off when the pipeline around it changes
- fill the polygons of a layer the geometry probe did not see, closes #42
- keep an opened image on the map when zoomed out, with level_min=0, closes #40
- take a build error out of the bar once the same pipeline builds, closes #41
- say the style pane's messages in two lines, and keep only that much room for them
- hold every pane and the status bar still, with the rule written down and a sweep that tests it
- give every dialog one height, and room of its own to each message that comes and goes
- keep the export dialog one size while its preview, container and estimate change
- keep a node's signs on its card, and stop a pane from sliding sideways, closes #43
- show and record the cause of a core error when GDAL's own message is empty (#38)
- support dem_slope from versatiles 5.17.1
- update upgrade:rust script to include recursive flag and cargo update
- hold Tauri at 2.12 until tauri-plugin-wdio-webdriver supports gtk 0.19, and lock versatiles 5.17
- keep the expression box on screen when the helper fills up, scrolling its chips instead

### Documentation

- correct what holds back proj-sys and TypeScript

### Tests

- build every shape of GeoJSON, which versatiles-rs 5.18 can read
- tell the export whether to build lower zoom levels, which it now asks for

### CI

- keep Dependabot from moving the Tauri crates to a new minor without their npm packages
- keep Dependabot from moving the other Tauri plugins to a new minor without their crates
- keep Dependabot from moving Tauri's npm packages to a new minor without the crates
- move workflows to Node 26

### Chores

- update versatiles-rs to 5.18.0, which adds dem_contour, and the other dependencies
- move css-what, glob and minimatch to their current majors
- allow @tauri-apps/api patch updates within 2.12
- update glyphs-latin to v3.20.4 and fonts to v3.2.0 with new digests
- Bump versatiles dependencies to version 5.17.1 in Cargo.toml
- update dependencies in package.json
- update fonts to v3.0.1 and glyphs-latin to v3.20.3
- update dependencies to version 5.17.0 for versatiles packages and bump tauri-build to 2.8
- update dependencies to latest versions

## v0.9.0 - 2026-11-26

### Features

- Close a status bar panel with the × in its corner, even when the bar's button for it is gone.

### Fixes (from VersaTiles 5.16)

- Elevation mosaics are composited as heights and encoded without loss. AVIF elevation inputs are refused, because their seams would change heights.
- `from_gdal_dem` is transparent where there is no height, including the dataset's nodata voids, instead of 0 m or -10000 m.
- Mosaics are encoded in the format of their inputs, not always as WebP.
- Container names in brackets may contain `-` and `.`, such as `[osm-vector]`.

### Updates

- VersaTiles 5.13 → 5.16, sprites from versatiles-style v9.1.3, Latin glyphs from versatiles-frontend v3.20.1.

## v0.8.0 - 2026-11-16

### Features

- browse and open files on a WebDAV server in the file dialog, its password kept in the keychain and out of every URL, closes #30
- draw pane titles in bold capitals on a band and an Inspector item in the regular weight, so the panel's hierarchy reads top down
- one Open a file door, with web addresses as a tab of the file dialog rather than a door of their own
- give the file list column headers that sort it, folders still first
- show when a file last changed to the minute, not only the day
- say beta rather than alpha, on a ribbon tucked closer into the corner
- choose files in a dialog of Studio's own, with tabs for this computer and an SFTP server
- list folders on this computer and on SFTP servers for a file dialog of Studio's own, and keep where it was
- choose light, dark or the system's appearance from View → Appearance, kept across launches
- draw the tile grid dark or light by choice rather than by the window's theme, with a wider label halo
- offer to read layers only for vector sources, since a raster tile has none
- offer plain black, gray and white backgrounds, exact in either theme and fetching nothing
- mark only the tiles of the level being drawn, and edge a failed tile in red instead of ringing it
- reload the map from Map → Reload Map (⌘R), reading every source again and asking for every tile

### Fixes

- frame a source when it is opened, also in a window already showing something or one whose camera came back
- build the graph being edited through the workbench when a window opens, so the status bar no longer stays on "Opening …"
- mark a saved server with a server icon rather than a folder's
- write what is in a text field in the text's colour, not the grey of its label, so a value no longer reads as a placeholder
- lay the SFTP sign-in form across the dialog when no server is saved, instead of beside an empty column
- set the dialog's status in a statement, not an expression, so Svelte stops warning on every folder listed
- fade a disabled button as a whole, so a disabled Open or Export no longer looks like the one to press
- draw node and slot names in the regular weight, and refuse a side panel that sets its own bold or capitals
- draw the focus ring in a colour of its own, so focus no longer looks like selection
- move the focus to a tab selected from elsewhere, so a focused tab is never another than the chosen one
- say beta in the start screen's footer too, as the ribbon does
- keep the file list's column headers their full height above a long folder
- remember a server as soon as it signs in, with the folder it is in, not only once a file is chosen
- draw buttons with a face and an edge of their own, at 3:1 against the panel, so they no longer read as text
- round every column of sizes and heights to one unit and one decimal, so its values compare at a glance
- put Measure and Read layers in their groups as buttons, not in the headings where they read as title
- give the caption under the tile a fixed height and two lines, so stepping between tiles no longer resizes it
- keep the heat legend one height while zooming, with a dash at a level without figures
- say the layers are being read at the button, and keep Read every tile in place while they are
- say a measurement is running at its button, so the figures no longer move down and back up
- read out the pointed pixel on two lines that never wrap, so its caption stays one height
- keep the pixel histogram's caption to one line, so pointing at it no longer moves the tables below
- keep the size histogram's caption to one line, so pointing at the chart no longer moves the table below
- show a tile that is asked for again as waiting, not as the failure before it
- time a tile's deadline from when it gets a queue slot, so waiting behind other tiles no longer condemns a zoom
- turn the tile spinner, whose animation named the keyframes with Svelte's -global- prefix

### Documentation

- Q74, Tab follows the platform and passes plain buttons by on a Mac

### Tests

- list SFTP folders against versatiles-rs's TestSftpServer, links and the sign-in folder included
- ask the column headers against their own content rather than a pixel count, and see "Opening …" only when the open is slow enough to show it
- open the workbench in the UI suite, with real OSM tiles from download.versatiles.org and the core's own data written out by the core
- add a Playwright suite that renders Studio's pages in WebKit against a typed fake core, starting with the launcher and the file dialog
- expect the launcher's three doors and beta, and photograph the file dialog on each tab

### CI

- run the UI suite on every push and pull request, with the versatiles release Cargo.lock names, and let Linux's WebKit stop at buttons on Tab

### Chores

- upgrade versatiles-rs to 5.13.0

## v0.7.0 - 2026-11-13

### Features

- colour an expression from upstream's tokens, underline what its checker finds and say what it reads (closes #29)
- offer inside a vector_branch branch only what a branch can run, from upstream's verdicts (closes #28)
- write an expression in a dialog that offers its names, properties and values, and checks it as you pause
- read each layer's property keys and commonest values in the layer scan
- fold a slot to a one-line summary of its chain, problems included
- draw a node's sources as slots inside its box, then and else fixed for vector_branch
- draw a vector_branch's branches below it, named then and else, with each rail where it inserts
- add a vector_branch branch or a composite's source from the chain
- add an operation at the start of a vector_branch branch from the chain
- step number fields by upstream's hint, 0.05 for hillshade exaggeration
- offer upstream's named colour ramps in the ramp dialog, alpine, bathymetry and grayscale included
- draw squares eight levels below a heat tile, 256 a side
- draw the background's labels over every layer, not under the data
- add each zoom level's total tile size to the per-zoom table
- say how a raster tile is stored, from its PNG, WebP or JPEG headers
- name the latitude and longitude of the raster pixel under the pointer
- chart a raster tile's pixels per channel, or by height for a DEM
- check raster tiles for lossy heights, unused alpha, transparency and a single colour
- read the heights in a DEM tile, and draw them in grey
- show a raster tile pixel for pixel, with its size, channels, transparency and colours
- chart the tile sizes, over every level or one (closes #23)
- generate a colour ramp from a gradient and an elevation range (#17)
- say when the camera is outside the data's zoom range or extent, with a button back to it (#16)
- use the renamed osm-vector and satellite-raster tilesets (closes #22)
- fill the progress bar while a container opens, from versatiles-rs' index and pyramid progress (closes #21)
- check the asset pins in `npm run check` and move them in `npm run upgrade`

### Fixes

- show an expression's error without the header, the repeated expression and the command-line advice
- check an expression on Check or Cmd/Ctrl+Enter rather than at every pause
- give the expression helper a pencil, and its verdict a fixed box that shows upstream's message unwrapped
- switch off a vector_branch node without dropping its branch or moving else into then
- build against versatiles-rs 5.10's field metadata
- show and step the level the squares are drawn at, not a depth the zoom cannot reach
- give a tie between geometries to the more specific one, as documented
- draw the points of a layer the probe did not see in the inspector style
- lay out the data range notice as a grid, not by restyling the button (#16)
- keep the first preview and Reset view within the source's zoom range (#16)
- pin the Latin glyphs to versatiles-frontend v3.17.1
- pin the sprites to versatiles-style v9.1.0, matching the npm dependency

### Performance

- read tile sizes through the drawn source instead of reopening the container

### Documentation

- list vector_branch among the pipeline operations (#26)
- say a heat tile draws LOOK levels down, not six
- list vector_mask and from_h3 among the pipeline operations

### Tests

- frame a container by its tiles, not the world its metadata declares (closes #16)

### Chores

- update versatiles-rs to 5.12.0, with invert on vector_mask and raster_mask (closes #27)
- update versatiles-rs to 5.11.0, with raster_format's quality_map picked from a file
- update dependencies for prettier, vite, and maplibre-gl
- move glyphs-latin to v3.17.2
- upgrade dependencies, incl. versatiles 5.9.0 and @versatiles/style 9.1.0

## v0.6.0 - 2026-11-04

### Features

- give macOS 26 an Icon Composer icon, compiled ahead because tauri build crashes compiling it
- show a moving bar while a container opens (#21)
- mark the node a VPL problem points at, in red, with its message on hover
- offer named colour ramps in the ramp dialog, and write default for an unset ramp
- start a coloured relief with dem_hillshade ramp=default, which reads the file once
- read the declared versatiles/landcover@1.0 schema as other vector tiles

### Fixes

- prevent tokenless uploads for Dependabot in Codecov actions
- add missing dependencies to ignore list for major version updates
- pin the sprites to versatiles-style v8.1.1, matching the npm dependency
- let long values in dialogs wrap instead of scrolling the dialog sideways
- borrow the tile schema, which versatiles-rs 5.6 no longer copies

### Performance

- open a container once, and let the preview build on the source it opened

### Chores

- bump the cargo group across 1 directory with 3 updates
- update dependencies to latest versions

## v0.5.0 - 2026-10-30

### Features

- npm run install-local builds the app and puts it in /Applications - the new copy is complete before the old one goes
- raise the map's ground from DEM sources by default, as @versatiles/style does - a Style pane checkbox switches it off, and the topmost source wins
- edit dem_colorize's ramp in a dialog - colours by elevation with a preview, while the written stops stay the field
- draw and dissect MapLibre Tiles - versatiles-rs 5.5 stores MLT in every container, and a source now tells MapLibre so it stops decoding them as MVT
- start a coloured relief from a DEM container - the new source menu stacks versatiles-rs 5.5's dem_hillshade over dem_colorize

### Fixes

- a served tile that hits its deadline cancels its work too - versatiles-rs 5.5's CancelToken reaches the GDAL warp that dropping the future could not
- update release workflow to use GitHub App token for Homebrew tap

### Documentation

- update Rust version requirement to 1.98 in CONTRIBUTING.md
- bring the list of pipeline operations up to versatiles-rs 5.5

### CI

- give the Rust job 35 minutes - it takes 22, so a slow Codecov upload alone ran it out of time at 25

### Chores

- move the sprites pin to versatiles-style v7.1.0
- update dependencies in package.json and Cargo.toml

## v0.4.0 - 2026-10-18

### Features

- the analysis pane's layer table sorts by any column, its bars kept to the heaviest layer's scale
- the tile dialog's tables sort by any column - largest or A first, reversed on a second click, back to the tile's order on a third
- the tile dialog draws each layer in its own colour, matched by a swatch beside its name, and fades the rest when one is picked
- the tile dialog pins what was picked under its list - a layer's bytes, a feature's properties, the repair - so it stays in view however long the list is
- the tile dialog's navigator sits on the drawing's corner with the parent as its zoom-out, and the drawing shows the tile and an eighth of buffer, counting what reaches further
- the tile dialog keeps one size for every tile, with the address, the sizes and Show on map on its title row and a ✕ instead of a footer
- the tile dialog moves by a 3×3 grid - neighbours around the tile, diagonals included, its quarters to zoom in - with the parent and the address beside it
- the heat map draws six levels below the zoom on a black-to-white ramp up to a settable maximum, with an opacity slider and a heat-map-only switch
- the Style pane checks the style as it would be exported against the MapLibre style spec and lists what fails, layers named by id
- the layer scan checks the drawn tiles against the vector tile spec and the TileJSON, raises a count on the Analysis pane and offers vector_repair at the end of the chain
- the Analysis pane reads a sample of the drawn tiles and ranks their layers by share, with a bar of what each spends its bytes on and a zoom picker
- the map's popup names the drawn tile at the level the map requested, says stored from decompressed, opens on any click and leads to the tile dialog
- the tile dialog draws one tile alone with its layers, attributes, features and issues, moves between tiles, and opens from Inspect, the heat map and the Map menu
- the core dissects the drawn tile into layers, attributes, features with geometry as encoded, issues and a repair preview
- the heat map draws a deeper level's tile sizes as squares inside the map's tiles, with a legend and a level stepper
- the Analysis pane measures the selected source and lists its sizes per zoom and its biggest tiles
- the core walks a container's tile sizes per level, with percentiles and the biggest tiles, as a queued job
- add the kit's Tabs, Icon, BarPanel and BarRow parts, and a live Note
- add the kit's parts, Group, Field and Note, with the base classes and the one label width
- offer "Read as" only the kinds the tile format allows, and offer the fix when a theme draws nothing
- choose the theme from the palettes versatiles-style provides, stored by the library's own name
- make "Vector · other" the inspector style, a kind rather than a preset, and let the default appearance follow the kind
- drop the satellite preset from the Style pane, which is a background and not a way to draw vector data
- distinguish the switch that stops a build from the eye that hides a layer, and name what each export writes
- call a graph a source wherever a person reads it, with a glossary joining the two words
- name the selected graph in the Pipeline, Style and Inspector pane headers
- read the layer stack top of the map first, the way the sources list reads
- enhance coordinate parsing and ranking logic for improved accuracy and context
- update tooltip and search box hints for improved clarity and user experience
- hint the map search field with a multi-line tooltip of place, coordinate and tile examples
- search places, coordinates, tiles and bounding boxes from one field, with geocoding from geocode.versatiles.org
- curate the background maps for data, context and imagery, with a labels switch
- enhance button hover state for improved user interaction
- split the map controls into a search strip and a display column, with zoom, compass and a readout
- enhance RemoteDialog with tabbed navigation for recent and catalog shortcuts
- implement remote file opening dialog and associated catalog fetching logic
- add support for OpenMapTiles and Protomaps schemas
- add upgrade scripts and update package.json

### Fixes

- update glyphs-latin and fonts versions and digests in manifest.json
- build on versatiles-rs 5.4 - a composite keeps the sources upstream says it needs, and an unclosed ring is a check of its own
- a source's extent counts every zoom level, not only the deepest - versatiles-rs 5.2 and its geo_extent, so satellite.versatiles is the world rather than Guadeloupe
- the tile dialog draws every n-th feature of each layer past its cap, now 20,000, instead of the first 5,000, which drew one sorted layer two thirds across
- the tile dialog scrolls a long list inside its tab panel, as tall as the drawing, instead of scrolling the whole dialog
- Measure and Read layers are buttons, and the Analysis pane only offers to show the heat map, not to hide it
- the style export copies the map's style through JSON, since structuredClone refuses the Svelte proxies inside it and the style check failed on every change
- a choice shows a value its list lacks, a live note holds one line, and the style exports fit one row
- a menu keeps the keyboard when a choice leads to a second list, the inspector's title sits at body size, and a screenshot walk photographs every surface
- keep a folded pane's contents mounted so its tab, draft and filter survive the fold
- let the eye on a source's own row in the Layers pane hide every layer it draws
- resolve the builders' default URLs against tiles.versatiles.org, so satellite imagery draws in Studio
- keep eyes stored under the pre-v7 "Sites" and "Points of interest" categories working
- refactor map background handling and update style builders

### Refactoring

- put the Pipeline tabs on Tabs, the delete confirm on quiet danger, the inspector's facts on the kit, and rename the classes that clashed with a part
- draw every glyph button, switch, eye and chevron with the shared Icon instead of text
- put the launcher on the kit - Note for its lines, the icon for forget, the link for github
- put the status bar's panels and the boundary on the kit - BarPanel, BarRow, Tabs and the link
- put the map's controls and the popups on the kit - one popover face, one cursor highlight, arrows in every panel, and the map's own button class
- put the six dialogs on the kit - Group, Note, Tabs, facts and the add and icon buttons
- put the Inspector on the kit
- put the Layers pane and the layer row on the kit
- put the Style pane on the kit
- put the Pipeline pane, the crop and the node cards on the kit, and give the sidebar one surface
- put the Sources pane on the kit
- move each pane's wiring out of App.svelte into a Section beside it, and name the selection once
- one typed pane registry with title and scope, checked against the core's catalogue
- give the Style pane the data-and-actions shape the other panes have, with its export dialogs in a state module

### Documentation

- say why the web upgrade skips @tauri-apps/api and keeps WebdriverIO on 9
- S14 plans the Analysis pane, the deep-level heat map and the tile dialog, and Q72 supersedes Q12
- shorten the S13 and Q71 entries, and raise the three document budgets on purpose
- S13 in the history, Q71 in the decision log, the widened kit in styling.md and the new parts in the inventory
- specify the kit, the two heading levels and the one density, and plan S12
- record Q69, the kind picks the editor, and update the UI concept and history for S11
- record the left-pane work as S10, after the S8 and S9 the history already had, and plan S11
- bring the pane header comments in line with Q50 and Q62
- remove outdated planning documents and identifiers sections from README

### Tests

- openProject waits for the chain as well as the map, so a story cannot press a button the window has not enabled yet
- kit.test.ts covers every component - notes, tabs, glyphs, popovers, disabled fades and the accent of native controls
- refuse a pane that spells a part of the kit by hand, and put the pane header's chevron on the kit

### Chores

- bump actions/upload-artifact in the action group
- upgrade dependencies
- update tauri-plugin-dialog to version 2.8.3 and syn to version 3.0.9
- update @tauri-apps/api to version 2.12.4 and modify upgrade:rust script
- update dependencies and devDependencies in package.json

### Other

- style: give base.css a baseline for native controls, a pressed state, one disabled opacity, and the popover, add, link and facts parts
- Update dependencies across the project
- style: add latest release badge to README for improved visibility

## v0.3.0 - 2026-08-30

### Features

- add Control::Steps for per-zoom quality settings
- refine sampling logic to ensure comprehensive level coverage and establish minimum sample thresholds
- enhance export dialog to allow selection of container format and compression options
- add compression options for tile exports and estimates
- update export estimation to remove time prediction and improve accuracy of size reporting
- add detailed error handling for writable exports to improve user feedback on tile selection
- enhance job entry tracking with new anchor structure for accurate rate measurement
- replace hardcoded file fields with dynamic registry lookup for improved accuracy
- enhance tile probing to optimize raster source handling and improve performance
- implement tile serving with deadline management to prevent hanging requests
- add tile failure handling and deadline management for improved user feedback
- enhance field suggestions by integrating upstream node layer information
- update file dialog filtering logic to use per-argument accepts for improved path handling
- add file dialog filtering based on field extensions and refactor related components
- implement caching for reusable read nodes in VPL to optimize pipeline builds
- extend control mapping to include GeoDataPath and TileFilePath for path validation
- update versatiles packages to version 4.12.1 for compatibility
- update documentation to reflect upstream changes and adjust size budgets
- update versatiles packages to version 4.12 for compatibility
- add georeferencing tests for raster fixtures and handle spatial reference validation
- enhance error reporting and validation for VPL constructs and formats
- update color handling logic to reflect type changes in 4.11 and remove deprecated roles
- introduce new control type 'Char' and update related logic for character handling
- update versatiles packages to version 4.11 and refactor related code for compatibility
- add tests for tile size documentation consistency and control type validation
- add color detection logic in operations to ensure proper control handling for color fields
- add validation for color fields to ensure three-byte representation in registry
- enhance control handling in NodeArgument to ensure type safety and improve user feedback for unsupported controls
- enhance field suggestion logic to ensure accurate column mapping and improve registry access
- add exhaustive control handling in summarise function to ensure compile-time safety
- add root directory handling to path injection model
- implement new source opening functionality and update related tests
- enhance geospatial data handling by adding .aux.xml files and updating README
- add CodeQL model and pack configuration for path validation
- update documentation to include SourcesPane and clarify styling rules
- refactor layer handling by introducing declaredLayers function and removing layersIn
- add detach method to Waiter interface to manage signal cleanup in TileQueue
- add tests for PipelinePane to ensure document-specific draft handling and error reporting
- refactor preview handling to unify hairlines management and improve state clarity
- add documentation for the layer stack and update test for layer size
- enhance pane reconciliation and add utility for precise element selection in E2E tests
- update architecture and decisions documentation to clarify layer reordering and UI structure
- add end-to-end tests for source selection and layer management
- Implement layer reordering functionality
- implement filter reading and writing for layers
- enhance layer management with segment handling and visibility features
- add categories and tree structure for layer management with tests
- implement segment-based order handling and visibility management for sources
- introduce placeholderFor function to differentiate source URLs in exported styles
- implement preview caching to skip unnecessary rebuilds for unchanged pipelines
- enhance error reporting by including context in status bar and error messages
- refactor Picker to use shared popup logic and introduce Menu component
- add color control with swatch support and enhance color handling in operations
- implement choice control for fields with limited options and improve unset handling
- implement reanchoring of file references in VPL saving to ensure paths are correctly relative or absolute
- optimize remote document fetching by reducing request size and improving performance
- implement drawableLayers function to ensure derived styles reflect all declared layers
- enhance import handling for JSON formats and improve source parameter resolution
- enhance project pane visibility and messaging for empty states across components
- update bbox handling to ensure correct parsing and representation as four numbers
- implement bbox field for map interaction and enhance rectangle handling
- enhance report generation and redaction logic for improved privacy and clarity
- enhance style composition to retain all sources and improve layer source handling
- adjust z-index for dropdown and map controls to ensure proper layering
- reorganize map controls into a single stack and implement shared dropdown for background and views
- implement grid level control and requested zoom logic for TileGrid component
- implement busy markers for pending tiles in TileActivity component
- enhance inspector pane to display selected graph's output and inputs distinctly
- implement layer overrides for all vector sources in style rendering
- document tile swap behavior and its impact on style updates in architecture
- enhance addContainerToMap and tile-swap functionality to support tile swapping and source management
- implement tile swapping functionality to optimize style updates and prevent unnecessary rebuilds
- enhance style application handling to prevent blocking subsequent styles when no changes occur
- enhance tile request handling to support multiple concurrent requests and improve state management
- implement disabled operations tracking in graphs and projects, ensuring exports reflect current state
- enhance NodeChain and PipelinePane with visual indicators for node states and add e2e tests for switching operations
- refactor import handling by removing ImportCards and integrating Picker for graph creation
- add path control type and update related components for file handling
- add file picker functionality for path parameters and enhance NodeArgument tests
- improve UI and test descriptions for file handling and drop hints
- add "New empty project" option to launcher and update UI components
- implement window visibility control for end-to-end testing
- enhance end-to-end testing with detailed failure logging and evidence capture
- add end-to-end testing job to CI and update documentation
- add restored flag to manage camera state during refresh
- include rate and ETA in job progress events and update handling
- simplify landing screen controls and add tests for functionality
- enhance tile handling and error reporting for MapLibre integration
- update landing screen to launcher window and improve project handling
- refresh menu state on window focus to reflect project status
- update window management and launcher behavior for improved project handling
- implement launcher window and project opening functionality
- update layout handling to support per-project layouts and improve window management
- implement project-specific job handling and event reporting
- implement unmount_prefix to remove mounts by window prefix feat(docs): update Release 3 scope to reflect changes in mount handling feat(sources): adjust open_container to use project-specific mount names feat(vpl): modify graph handling to ensure unique mounts per window feat(state): enhance Project struct to manage mount prefixes for windows
- update README and decisions for Release 3 scope, add new documentation for project window functionality
- implement style application logic to avoid mid-load errors in MapLibre
- add functionality to show problem log in file manager
- replace AppBar with native menu items for fonts and updates, add UpdateDialog
- implement native menu for project actions and integrate with app state
- implement problem report saving and issue creation functionality
- implement Boundary component to isolate failures in Svelte application
- enhance diagnostics logging and reporting functionality
- implement diagnostics reporting and management
- add tests for addContainerToMap and removeContainerFromMap functions
- implement unwrap function and add tests for help popover functionality
- add tests for style pane functionality and gesture handling
- add comprehensive tests for document, export, graphs, jobs, layout, project, and updates state management
- add validation tests for MapLibre style acceptance and adjust style handling
- update StylePane to rename 'Relief' to 'Hillshade' and adjust tests accordingly
- add StylePane tests and Tauri stub for rendering in JSDOM
- refactor error handling in status management and add tests for message unwrapping
- add state management for graphs and exporting functionality
- integrate document state management for improved editor reactivity
- implement crop shape utilities and tests for rectangle, outside, boxBetween, and isRectangle functions
- add controls and slider functionality for style pane
- implement layout management for window state and pane handling
- enhance background handling in style composition and add related tests
- add clear functionality for recolor, raster, and hillshade fields in style pane
- implement pruning of style overrides for layers no longer present
- add hillshade support for elevation sources and enhance style management
- implement draw order management for style sources and enhance stack handling
- implement composeStyle function for stacking sources and managing draw order
- add raster adjustment functionality to style management
- implement styleFor function to enhance style derivation and reporting in the map
- implement tile schema handling and source kind selection in style management
- add Release 2 scope and style use cases documentation

### Fixes

- standardize button label from "＋" to "+" for consistency across documentation and code
- update test to use a unique temporary file for unusual delimiter handling
- open a file dropped on the launcher
- update cpufeatures dependency from 0.3.0 to 0.3.1
- standardize border-radius values in LayerRow and StylePane components
- tell a superseded build from a graph that draws nothing
- improve range request handling and add loopback server for testing
- correct coordinate parsing order and update placeholder text for clarity
- ensure layer overrides are correctly applied for unstyled sources and prevent unnecessary entries in the recipe
- correct markdown links in architecture, decisions, ecosystem, history, and UI documents style: adjust spacing tokens for better layout differentiation in the pipeline pane feat: enhance NodeChain and PipelinePane components for improved visual hierarchy and functionality
- replace test command with coverage command for web tests
- update coverage include pattern to exclude scripts and svelte files
- update test command to remove coverage flag for web tests
- replace incorrect glyphs with the correct multiplication sign for delete actions
- update references from Pipeline to Sources pane in documentation and code

### Refactoring

- update sha2 dependency to 0.11 and adjust digest handling in asset manager
- Add workbench module and tests for document handling and state management
- consolidate window event handling into a dedicated module
- modularize map composition logic and add tests for style handling
- hold the preview's state as one record
- improve comments for clarity and consistency across multiple files
- update inspector pane to display inputs above results and improve fold functionality
- end-to-end tests and application structure
- implement status management and stack handling for map rendering
- style handling to support graph-specific appearances
- update documentation link definitions to support multiple files

### Documentation

- remove unnecessary brackets in comments for clarity across multiple files
- update comments for clarity and consistency in VPL and IPC modules
- update release history and documentation references for accuracy
- enhance architecture and components documentation for clarity and detail
- clarify comments in utility class description for better understanding
- Add tests for decision log chapter order and decision filing
- Refactor documentation for clarity and accuracy
- Reduce word budget for decisions documentation from 8250 to 5000 to better align with current content expectations.
- Refactor documentation links and references to use the consolidated history document
- fix hyphen
- Refine documentation across multiple files

### Tests

- update test to use from_debug for consistent tile retrieval and ensure filter effectiveness
- adjust button order in UpdateDialog for consistency with other dialogs
- enhance end-to-end testing setup with binary validation
- add geospatial data files for testing
- enhance component organization tests to validate pane naming and inventory documentation
- add end-to-end testing support with WebDriverIO

### Chores

- update versatiles package versions to 4.12.2 in Cargo files
- update package.json to add @puppeteer/browsers override
- update dependencies and package versions

### Other

- style: enhance accessibility by updating button titles and aria-labels in LandingScreen and StepsDialog
- style: update save dialog title to include ellipsis for consistency with other dialog titles
- style: update labels in Inspector component to sentence case for improved readability
- style: add truncation to file paths in CopyDialog and Picker components for improved readability
- style: update typography for section labels in MapControls and Inspector; adjust letter-spacing in DiagnosticsPanel
- Refactor VPL semantics and validation logic
- Refactor UI structure and functionality for graph management
- Refactor graph and preview handling to improve node visibility and state management
- Refactor project management to support one project per window

## v0.2.0 - 2026-08-24

### Features

- add semantics module to define field meanings and roles
- add missing map-label token and ensure all tokens are defined in tests
- add AlphaRibbon component and integrate tauri-plugin-opener for external URL handling
- enhance FeaturePopup to restrict queries to Studio's tiles and improve positioning logic
- enhance CropOverlay to support draft rectangle visualization during dragging
- implement live cost estimation in ExportDialog and update related documentation
- AssetManager is now a AssetsDialog
- add bundle-local script for building installer locally
- implement commit functionality for filter edits in LayerTree
- the layer tree edits filters, which is where the expressions are
- build and release for Windows, x64 and arm64
- update README and add CONTRIBUTING guide for v0.1.0 release
- the tap generates the cask
- update Homebrew cask after publishing release assets
- publish once the manifest verifies

### Fixes

- update Tauri dependencies and improve caching strategy
- improve CropOverlay layer management and repaint logic
- repair CropOverlay
- the map stops jumping back when the pipeline changes
- add sqlite3 installation for Windows runners in CI and release workflows
- npm needs a shell on Windows, and a dead spawn must say so
- .mbtiles is not a vector tile
- put the install text on the page, and verify the manifest

### Refactoring

- improve role definitions and structure in semantics module
- map overlays and source layer handling
- update CropSection to be folded away by default and improve Pipeline pane button styling
- remove PipelineOutput component and integrate output details into ExportDialog
- remove redundant section label from PipelineOutput component
- update button styling and introduce primary button class for consistency across dialogs
- move views to the top left
- update UI layout for camera controls and views: Adjust positioning of named views and jump-to-coordinate box for improved usability. Ensure controls for viewing results are clearly separated, enhancing the overall interface experience.
- bookmarks to views: Rename bookmarks to views, moving functionality to the map interface. Update UI components and commands to reflect the change, ensuring application-wide view management. Remove old bookmark code and integrate new view handling in the inspector and map controls.
- remove unused source property from Bookmark and related components
- simplify Inspector component by removing unused props and elements
- replace URL.pathname with fileURLToPath for cross-platform compatibility
- the preview synchronisation gets its own module
- one archive writer, one modal shell

### Documentation

- expand ecosystem.md with detailed field semantics and roles for operations
- clean up milestone item formatting in scope release document
- update scope release document to reflect changes in Windows builds and code signing
- release notes for v0.1.0, written rather than generated

### Build

- Windows ships x86_64 only

### Chores

- update Rust version to 1.94 and versatiles dependencies to 4.10.0

### Other

- remove deployment functionality and related components

## v0.1.0 - 2026-08-22

The first release. VersaTiles Studio opens map tiles, edits the pipelines that produce them, designs
styles over them and writes new tile sets - without a terminal and without a full GIS. It works
offline from first launch: the fonts and sprites a map needs are in the installer.

### Open and explore

- Opens `.versatiles`, `.mbtiles`, `.pmtiles` and `.tar` containers, from disk or over HTTP.
- Every attribute of the feature under the cursor, the container's own metadata and TileJSON, a
  z/x/y grid, jump-to-coordinate, and bookmarks that outlive the window.
- The window comes back as you left it - viewport, panes, and what was open.

### Edit a pipeline, and watch it

- A VPL document as a chain of nodes or as text, both over one document, with one undo stack across
  every graph in the project.
- Each node carries its own parameters, generated from the operation's own metadata - so an
  operation added upstream appears here with no work.
- The map redraws as you type. Tiles still being produced are shown as such rather than as gaps.
- Mistakes are underlined where they are, using the same check `versatiles` itself runs.

### Import and convert

- GeoJSON and its line-delimited forms, shapefiles, CSV tables of points, and raster sources -
  GeoTIFF, COG, a VRT mosaic, or a scanned PNG or JPEG.
- A CSV import reads its own header and fills in what it can.
- Export to `.versatiles`, `.mbtiles` or `.pmtiles`, cropped by a rectangle drawn on the map and a
  zoom range, with an estimate of the size and time before the run starts.
- Long jobs report progress and can be cancelled.

### Design a style

- Six presets from `@versatiles/style`, plus one derived from whatever layers your tiles turn out to
  contain - useful before a style exists.
- Global recolouring, and a searchable tree of every layer to hide, recolour or restrict by zoom.
- Export as `style.json`, as `@versatiles/style` code, or as a bundle carrying its own fonts and
  sprites.
- Extra font families install on demand and are verified against a pinned checksum.

### Take it elsewhere

- A project is a directory of real files: `project.yaml` beside `.vpl` pipelines and a `style.json`,
  each usable without Studio.
- "Save a copy" carries the data your pipelines read and rewrites them to match, as a folder or one
  `.zip`, so the result opens on another machine.
- The `versatiles convert` command, a `serve` config, a Dockerfile and a GitHub Action that
  reproduce the same result on the command line.

### Not yet

- **macOS builds are not notarised**, so macOS refuses them on first launch; the install notes below
  say how to get past it. Windows is not built at all.
- Updates are checked when you ask, never on a timer, and a `.deb` install cannot update itself -
  the package manager owns it.
- The layer tree cannot edit a value that is an expression; it shows it and leaves it alone.

