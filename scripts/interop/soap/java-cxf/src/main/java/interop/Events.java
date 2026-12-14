package interop;

/** One JSON object per line on stdout: the peer's evidence, read by run-soap.mjs. */
final class Events {
  private Events() {}

  static synchronized void emit(String event, String... pairs) {
    StringBuilder line = new StringBuilder("{\"event\":").append(quote(event));
    for (int i = 0; i + 1 < pairs.length; i += 2) {
      line.append(',').append(quote(pairs[i])).append(':').append(quote(pairs[i + 1]));
    }
    System.out.println(line.append('}'));
    System.out.flush();
  }

  private static String quote(String value) {
    if (value == null) return "null";
    StringBuilder out = new StringBuilder("\"");
    for (char c : value.toCharArray()) {
      if (c == '"' || c == '\\') out.append('\\').append(c);
      else if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
      else out.append(c);
    }
    return out.append('"').toString();
  }
}
