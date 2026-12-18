using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace Axazure.ProjectOps.FinancialForecast
{
    /// <summary>Time zone resolution (same chain as CalculateEvmPlugin) and JSON helpers. Pure code: no Dataverse types.</summary>
    public static class ForecastSupport
    {
        /// <summary>Windows id first (plugin sandbox, .NET Framework), IANA id last (Linux/tests).</summary>
        public static TimeZoneInfo ResolveZone(string configuredId)
        {
            string wanted = string.IsNullOrWhiteSpace(configuredId) ? "Romance Standard Time" : configuredId.Trim();
            foreach (var id in new[] { wanted, "Romance Standard Time", "Europe/Madrid" })
            {
                try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
                catch (TimeZoneNotFoundException) { }
                catch (InvalidTimeZoneException) { }
            }
            throw new TimeZoneNotFoundException("Time zone '" + wanted + "' was not found, nor 'Romance Standard Time' / 'Europe/Madrid'.");
        }

        public static string Quote(string s)
        {
            var sb = new StringBuilder("\"");
            foreach (char c in s ?? "")
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                else sb.Append(c);
            }
            return sb.Append('"').ToString();
        }

        public static string Num2(decimal v) { return Math.Round(v, 2, MidpointRounding.AwayFromZero).ToString("0.00", CultureInfo.InvariantCulture); }

        /// <summary>Minimal tolerant JSON reader (no external packages). Objects → Dictionary (case-insensitive keys), arrays → List, numbers → decimal.</summary>
        public static bool TryParseJson(string text, out object value)
        {
            value = null;
            if (string.IsNullOrWhiteSpace(text)) return false;
            try
            {
                int i = 0;
                value = ReadValue(text, ref i, 0);
                SkipWs(text, ref i);
                if (i != text.Length) { value = null; return false; }
                return true;
            }
            catch (FormatException) { value = null; return false; }
        }

        static void SkipWs(string s, ref int i) { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; }

        static object ReadValue(string s, ref int i, int depth)
        {
            if (depth > 64) throw new FormatException("Too deep");
            SkipWs(s, ref i);
            if (i >= s.Length) throw new FormatException("Unexpected end");
            char c = s[i];
            if (c == '{')
            {
                i++;
                var d = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
                SkipWs(s, ref i);
                if (i < s.Length && s[i] == '}') { i++; return d; }
                while (true)
                {
                    SkipWs(s, ref i);
                    if (i >= s.Length || s[i] != '"') throw new FormatException("Key expected");
                    string k = ReadString(s, ref i);
                    SkipWs(s, ref i);
                    if (i >= s.Length || s[i] != ':') throw new FormatException("':' expected");
                    i++;
                    d[k] = ReadValue(s, ref i, depth + 1);
                    SkipWs(s, ref i);
                    if (i < s.Length && s[i] == ',') { i++; continue; }
                    if (i < s.Length && s[i] == '}') { i++; return d; }
                    throw new FormatException("',' or '}' expected");
                }
            }
            if (c == '[')
            {
                i++;
                var l = new List<object>();
                SkipWs(s, ref i);
                if (i < s.Length && s[i] == ']') { i++; return l; }
                while (true)
                {
                    l.Add(ReadValue(s, ref i, depth + 1));
                    SkipWs(s, ref i);
                    if (i < s.Length && s[i] == ',') { i++; continue; }
                    if (i < s.Length && s[i] == ']') { i++; return l; }
                    throw new FormatException("',' or ']' expected");
                }
            }
            if (c == '"') return ReadString(s, ref i);
            if (Literal(s, ref i, "true")) return true;
            if (Literal(s, ref i, "false")) return false;
            if (Literal(s, ref i, "null")) return null;
            int st = i;
            while (i < s.Length && "+-0123456789.eE".IndexOf(s[i]) >= 0) i++;
            decimal n;
            if (i == st || !decimal.TryParse(s.Substring(st, i - st), NumberStyles.Float, CultureInfo.InvariantCulture, out n)) throw new FormatException("Bad value");
            return n;
        }

        static bool Literal(string s, ref int i, string lit)
        {
            if (string.CompareOrdinal(s, i, lit, 0, lit.Length) != 0) return false;
            i += lit.Length;
            return true;
        }

        static string ReadString(string s, ref int i)
        {
            var sb = new StringBuilder();
            i++;
            while (i < s.Length)
            {
                char c = s[i++];
                if (c == '"') return sb.ToString();
                if (c != '\\') { sb.Append(c); continue; }
                if (i >= s.Length) break;
                char e = s[i++];
                switch (e)
                {
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'u':
                        int code;
                        if (i + 4 > s.Length || !int.TryParse(s.Substring(i, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code)) throw new FormatException("Bad escape");
                        sb.Append((char)code); i += 4; break;
                    default: sb.Append(e); break;   // \" \\ \/ and anything else
                }
            }
            throw new FormatException("Unterminated string");
        }
    }
}
