# Compute settings suggestions on the device, behind an explicit opt-in

The chat may show numeric suggestions for basal, insulin sensitivity and carb ratio only after the Product User accepts a prominent warning on that device. The numbers come from a deterministic Autotune-style calculation ported from oref0 (MIT) that runs locally on recorded Nightscout history. A language model never originates a setting value: with the opt-in on it may discuss direction and size, quoting only what the calculation produced, and dose instructions stay blocked. Every suggested value is limited to 70%–120% of the recorded setting, and the app still never writes to Loop or Nightscout (ADR 0001). Without the opt-in the previous rule holds: no setting changes, not even a direction.

We accepted an unvalidated estimate in exchange for a practical bottom line, because the alternative was a chat that described problems and refused to say what could be changed.
