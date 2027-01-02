import { minOf, timeLabels, OPEN_MIN, CLOSE_MIN } from "./tapeAxis";

test("time labels: the familiar hours for the whole day, round times inside a window", () => {
  expect(timeLabels(OPEN_MIN, CLOSE_MIN).map((l) => l.label)).toEqual(["9:15", "10", "11", "12", "1", "2", "3", "3:30"]);
  expect(timeLabels(OPEN_MIN, CLOSE_MIN, true).map((l) => l.label)).toEqual(["9:15", "11", "1", "3:30"]);
  expect(timeLabels(minOf("09:25"), minOf("11:25")).map((l) => l.label)).toEqual(["9:30", "10:00", "10:30", "11:00"]);
  expect(timeLabels(minOf("13:10"), minOf("14:10")).map((l) => l.label)).toEqual(["1:15", "1:30", "1:45", "2:00"]);
  expect(timeLabels(minOf("13:10"), minOf("14:10"), true).map((l) => l.label)).toEqual(["1:30", "2:00"]);
});
