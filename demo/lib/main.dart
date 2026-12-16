import 'package:flutter/material.dart';

void main() {
  runApp(const OrcaFlutterDemoApp());
}

/// Small scaffold for trying the OrcaFlutter toolbar: press Run, then flip
/// "Break the layout" to raise a RenderFlex overflow the Diagnostics tab catches.
class OrcaFlutterDemoApp extends StatelessWidget {
  const OrcaFlutterDemoApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'OrcaFlutter Demo',
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: Colors.teal),
        useMaterial3: true,
      ),
      home: const DemoHomePage(),
    );
  }
}

class DemoHomePage extends StatefulWidget {
  const DemoHomePage({super.key});

  @override
  State<DemoHomePage> createState() => _DemoHomePageState();
}

class _DemoHomePageState extends State<DemoHomePage> {
  int _count = 0;
  bool _breakLayout = false;

  void _increment() => setState(() => _count += 1);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('OrcaFlutter Demo')),
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text('You have pushed the button this many times:'),
            Text(
              '$_count',
              style: Theme.of(context).textTheme.headlineMedium,
            ),
            const SizedBox(height: 24),
            SwitchListTile(
              title: const Text('Break the layout'),
              subtitle: const Text('Forces a RenderFlex overflow for Diagnostics'),
              value: _breakLayout,
              onChanged: (value) => setState(() => _breakLayout = value),
            ),
            if (_breakLayout)
              // Row inside a Row without Flexible overflows by a fixed amount.
              const Row(
                mainAxisSize: MainAxisSize.max,
                children: [
                  SizedBox(width: 600, height: 24, child: Text('This row is intentionally too wide')),
                ],
              ),
          ],
        ),
      ),
      floatingActionButton: FloatingActionButton(
        onPressed: _increment,
        tooltip: 'Increment',
        child: const Icon(Icons.add),
      ),
    );
  }
}
