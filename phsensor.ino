#define SensorPin A0         // Pin connected to the pH sensor
#define Offset 0.00          // Calibration offset (adjust after a two-point buffer calibration)
#define SamplingInterval 1000 // ms between readings (the old 20 ms constant was masked by delay(1000))
#define ArrayLength 40       // Number of readings in the moving average

// Fix (2026-12-10): the buffer starts empty and only the filled slots are averaged.
// Before, it started as 40 zeros and was always divided by 40, so for the first ~36 readings
// after every power-on the reported pH was about k/40 of the true value: a false
// "contaminated" alarm on every reboot. The average is also kept as a float now
// (integer division threw away the fraction). See docs/engine.mjs firmwareOriginal/firmwareFixed.

int pHArray[ArrayLength];
int pHArrayIndex = 0;
int pHCount = 0;             // how many slots hold a real reading

void setup() {
  Serial.begin(9600);
  pinMode(SensorPin, INPUT);
}

float averageAnalogRead() {
  long sum = 0;
  for (int i = 0; i < pHCount; i++) sum += pHArray[i];
  return pHCount ? (float)sum / pHCount : 0.0;
}

void loop() {
  static unsigned long samplingTime = 0;
  if (millis() - samplingTime >= SamplingInterval) {
    samplingTime = millis();
    pHArray[pHArrayIndex++] = analogRead(SensorPin);
    if (pHArrayIndex == ArrayLength) pHArrayIndex = 0;
    if (pHCount < ArrayLength) pHCount++;
    float voltage = averageAnalogRead() * 5.0 / 1024;
    float pHValue = 3.5 * voltage + Offset;
    Serial.print("pH Value: ");
    Serial.println(pHValue);
  }
}
