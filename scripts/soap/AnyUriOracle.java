// The xsd:anyURI verdict of the JDK's Xerces for each line of stdin, a base64
// UTF-8 string: 1 valid, 0 refused by the validator, one line each. Any other
// failure ends the program with an error, never a verdict. Used by
// scripts/measure-anyuri.mjs only, which gives it only text XML can carry.
import javax.xml.XMLConstants;
import javax.xml.transform.stream.StreamSource;
import javax.xml.validation.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
public class AnyUriOracle {
  public static void main(String[] a) throws Exception {
    String xsd = "<xs:schema xmlns:xs='http://www.w3.org/2001/XMLSchema'><xs:element name='u' type='xs:anyURI'/></xs:schema>";
    Schema s = SchemaFactory.newInstance(XMLConstants.W3C_XML_SCHEMA_NS_URI).newSchema(new StreamSource(new StringReader(xsd)));
    Validator v = s.newValidator();
    BufferedReader r = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    String line;
    while ((line = r.readLine()) != null) {
      String t = new String(Base64.getDecoder().decode(line), StandardCharsets.UTF_8);
      String esc = t.replace("&","&amp;").replace("<","&lt;").replace(">","&gt;");
      StringBuilder b = new StringBuilder();
      for (int i=0;i<esc.length();i++){char c=esc.charAt(i); if(c<0x20) b.append("&#"+(int)c+";"); else b.append(c);}
      try { v.validate(new StreamSource(new StringReader("<u>"+b+"</u>"))); System.out.println("1"); }
      catch (org.xml.sax.SAXParseException e) { System.out.println("0"); }
    }
  }
}
