# OrcaFlutter Demo

A minimal Flutter app for trying the OrcaFlutter toolbar end to end.

1. Open this repository in Orca — the panel discovers `demo · lib/main.dart` as its Run Entry
   (pick it under **Run Settings** if another Flutter project is selected).
2. Pick a device and press **Run**, then try Hot Reload, Hot Restart, Debug Paint, Widget
   Inspector, Slow Animations and the other toolbar toggles.
3. Flip **Break the layout** in the app to raise a `RenderFlex overflow`, open the **Diagnostics**
   section in the panel, and send it to the Orca agent.

Platform runners for iOS, macOS and web are checked in; `flutter test` runs the small widget
test in `test/`.

Run `flutter` from `PATH`. Do not run `fvm use` or `fvm flutter` in this folder: they create
`.fvm/flutter_sdk`, and Orca then refuses to load the plugin (`symlink not allowed in plugin content`).
