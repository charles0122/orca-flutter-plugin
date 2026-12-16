import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:orcaflutter_demo/main.dart';

void main() {
  testWidgets('counter increments and layout switch toggles', (tester) async {
    await tester.pumpWidget(const OrcaFlutterDemoApp());

    expect(find.text('0'), findsOneWidget);
    await tester.tap(find.byType(FloatingActionButton));
    await tester.pump();
    expect(find.text('1'), findsOneWidget);

    expect(find.text('This row is intentionally too wide'), findsNothing);
    await tester.tap(find.byType(SwitchListTile));
    await tester.pump();
    expect(find.text('This row is intentionally too wide'), findsOneWidget);
  });
}
