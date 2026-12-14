// Equipo con una o varias razones sociales: un solo servicio con un motor por cada una.
// La primera se configura en agente.ini; las demás, en la carpeta "empresas" (un archivo .ini por razón social, que
// crea el instalador). Cada motor tiene su llave del portal, su certificado, su carpeta de estado y sus propios
// hilos: si una razón social falla (p. ej. su certificado venció), las otras siguen trabajando.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;

namespace SisgenAgente
{
    public class GrupoMotores
    {
        readonly List<Motor> motores = new List<Motor>();
        public int Cantidad { get { return motores.Count; } }

        public GrupoMotores(Config principal)
        {
            var configs = new List<Config> { principal };
            if (Directory.Exists(Config.CarpetaEmpresas))
                foreach (var ruta in Directory.GetFiles(Config.CarpetaEmpresas, "*.ini").OrderBy(x => x, StringComparer.OrdinalIgnoreCase))
                {
                    try
                    {
                        var c = Config.Adicional(ruta, principal);
                        // Dos motores sobre los mismos datos (o con la misma llave) enviarían todo dos veces
                        if (configs.Any(x => Igual(x.CarpetaDatos, c.CarpetaDatos))) throw new Exception("la carpeta " + c.CarpetaDatos + " ya la lee otra razón social de este agente");
                        if (configs.Any(x => x.Llave == c.Llave)) throw new Exception("su llave ya la usa otra razón social de este agente");
                        configs.Add(c);
                    }
                    catch (Exception e) { Log.Error("Razón social " + Path.GetFileNameWithoutExtension(ruta) + " omitida: " + e.Message); }
                }
            if (configs.Count > 1) principal.Nombre = NombrePrincipal(principal);
            foreach (var c in configs)
            {
                try { motores.Add(new Motor(c)); }
                catch (Exception e)
                {
                    if (configs.Count == 1) throw;
                    Log.Error("Razón social " + c.Nombre + ": no se pudo iniciar: " + e.Message);
                }
            }
        }

        static bool Igual(string a, string b)
        {
            return a.TrimEnd('\\').Equals(b.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
        }

        static string NombrePrincipal(Config c)
        {
            try { var e = Ventas.Empresa(c); if (e != null) return (string)e["rut"]; } catch { }
            return "principal";
        }

        public void Iniciar()
        {
            if (motores.Count > 1) Log.Info("Este equipo atiende " + motores.Count + " razones sociales.");
            foreach (var m in motores) m.Iniciar();
        }

        /// <summary>Se avisa a todos y se espera en conjunto (Windows da unos 30 segundos para detener el servicio).</summary>
        public void Detener()
        {
            foreach (var m in motores) m.PedirDetener();
            var limite = DateTime.Now.AddSeconds(motores.Count > 1 ? 20 : 30);
            foreach (var m in motores) m.EsperarFin(limite);
            Log.Info("Agente detenido.");
        }

        /// <summary>Un ciclo de cada razón social (diagnóstico). Si alguna falla se avisa, pero se revisan todas.</summary>
        public void Ciclo()
        {
            var fallas = new List<string>();
            foreach (var m in motores)
            {
                try { m.Ciclo(); }
                catch (Exception e) { if (motores.Count == 1) throw; fallas.Add(m.Nombre + ": " + e.Message); }
                finally { Log.Empresa = null; }
            }
            if (fallas.Count > 0) throw new Exception(string.Join("; ", fallas));
        }
    }

    /// <summary>
    /// Instalaciones con una sola carpeta "procesos" para varias carpetas de datos (datos, datos2…): los XML y los CAF
    /// de todas las razones sociales quedan juntos. Se lee el RUT emisor de cada XML para usar solo los propios.
    /// </summary>
    public class ProcesosCompartidos
    {
        static readonly System.Text.RegularExpressions.Regex Emisor = new System.Text.RegularExpressions.Regex(@"<RUTEmisor>\s*([^<\s]+)\s*</RUTEmisor>");
        const int BytesInicio = 8192; // el emisor viene al principio del documento
        readonly Config cfg;
        readonly Dictionary<string, string> rutDe = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        string rut;
        bool compartidos;
        DateTime revisado = DateTime.MinValue;

        public ProcesosCompartidos(Config c) { cfg = c; }

        public static string Normalizar(string r) { return (r ?? "").Replace(".", "").Replace("-", "").Trim().TrimStart('0').ToUpperInvariant(); }

        /// <summary>RUT propio si la carpeta procesos es de varias razones sociales; null si es de una sola (no hay que filtrar).</summary>
        public string RutSiCompartidos()
        {
            if ((DateTime.Now - revisado).TotalMinutes < 60) return compartidos ? rut : null;
            var propia = Ventas.Empresa(cfg);
            if (propia == null) return null;
            rut = Normalizar(propia["rut"] as string);
            compartidos = false;
            string raiz = Path.GetDirectoryName(Path.GetDirectoryName(cfg.CarpetaDte));
            if (rut.Length > 0 && !string.IsNullOrEmpty(raiz) && Directory.Exists(raiz))
                foreach (var d in Directory.GetDirectories(raiz, "datos*"))
                {
                    if (!File.Exists(Path.Combine(d, "empres.dbf"))) continue;
                    try
                    {
                        var e = Ventas.Empresa(new Config { CarpetaDatos = d });
                        string otro = e == null ? "" : Normalizar(e["rut"] as string);
                        if (otro.Length > 0 && otro != rut) compartidos = true;
                    }
                    catch { }
                }
            revisado = DateTime.Now;
            return compartidos ? rut : null;
        }

        /// <summary>true si el XML es de esta razón social (o si no se pudo saber).</summary>
        public bool EsPropio(string ruta)
        {
            string propio = RutSiCompartidos();
            if (propio == null) return true;
            string emisor;
            if (!rutDe.TryGetValue(ruta, out emisor))
            {
                try
                {
                    using (var fs = new FileStream(ruta, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                    {
                        var b = new byte[BytesInicio];
                        int n = 0, leidos;
                        while (n < b.Length && (leidos = fs.Read(b, n, b.Length - n)) > 0) n += leidos;
                        var m = Emisor.Match(System.Text.Encoding.ASCII.GetString(b, 0, n));
                        emisor = m.Success ? Normalizar(m.Groups[1].Value) : "";
                    }
                }
                catch { return true; } // ocupado: se decide la próxima vez
                rutDe[ruta] = emisor;
            }
            return emisor.Length == 0 || emisor == propio;
        }
    }
}
