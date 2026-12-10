// Vigilante del servicio: que el agente no quede detenido.
//   - Una tarea de Windows (cuenta SYSTEM, cada 5 minutos) inicia el servicio si está detenido: por un reinicio
//     que falló, un error al arrancar o porque alguien lo detuvo.
//   - Windows reinicia el servicio al minuto si se cae o se cierra con error (también si falla al arrancar).
// La tarea la crea el propio agente cada vez que parte; el instalador la pausa mientras reemplaza archivos
// y la quita al desinstalar.
using System;
using System.Diagnostics;
using System.IO;

namespace SisgenAgente
{
    public static class Vigilante
    {
        public const string Tarea = "Agente Sisgen (vigilante)";
        const string Servicio = "SisgenAgente";

        static string Sistema(string exe) { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), exe); }

        /// <summary>Crea (o renueva y activa) la tarea vigilante y la recuperación ante fallas del servicio.</summary>
        public static void Asegurar()
        {
            try
            {
                int r = Ejecutar("schtasks.exe", "/Create /F /TN \"" + Tarea + "\" /SC MINUTE /MO 5 /RU SYSTEM /RL HIGHEST /TR \"" +
                    Sistema("sc.exe") + " start " + Servicio + "\"");
                if (r != 0) Log.Error("No se pudo crear la tarea vigilante del servicio (código " + r + ").");
                // Si el servicio se cae o se cierra con error, Windows lo vuelve a iniciar al minuto
                Ejecutar("sc.exe", "failure " + Servicio + " reset= 86400 actions= restart/60000/restart/60000/restart/60000");
                Ejecutar("sc.exe", "failureflag " + Servicio + " 1");
            }
            catch (Exception e) { Log.Error("Vigilante: " + e.Message); }
        }

        /// <summary>Mientras se instala o actualiza a mano: que la tarea no inicie el servicio a medio camino.</summary>
        public static void Pausar() { try { Ejecutar("schtasks.exe", "/Change /TN \"" + Tarea + "\" /DISABLE"); } catch { } }

        /// <summary>Al desinstalar el agente.</summary>
        public static void Quitar() { try { Ejecutar("schtasks.exe", "/Delete /TN \"" + Tarea + "\" /F"); } catch { } }

        static int Ejecutar(string exe, string args)
        {
            using (var p = Process.Start(new ProcessStartInfo(Sistema(exe), args)
            { CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true }))
            {
                p.StandardOutput.ReadToEnd();
                p.StandardError.ReadToEnd();
                if (!p.WaitForExit(30000)) { try { p.Kill(); } catch { } return -1; }
                return p.ExitCode;
            }
        }
    }
}
