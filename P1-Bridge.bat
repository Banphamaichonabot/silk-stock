<# :
@echo off
title Paperang P1 Bridge
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText('%~f0'); iex $s"
if errorlevel 1 pause
exit /b
#>
# ---------------------------------------------------------------------------
#  Paperang P1 Bridge  (Ban Pha Mai Chonnabot stock app)
#  Lets the web page print to a Paperang P1 over USB using the driver that
#  Windows already installed (USB Printing Support / usbprint.sys).
#  No driver change, no admin rights. Listens only on 127.0.0.1:9123 and only
#  answers https://banphamaichonabot.github.io (and localhost for testing).
#  First run: copies itself to %LOCALAPPDATA%\P1Bridge and starts with Windows.
#  Remove: delete that folder and the "P1Bridge" value under
#  HKCU\Software\Microsoft\Windows\CurrentVersion\Run
# ---------------------------------------------------------------------------
$ErrorActionPreference = 'Stop'
$Port = 9123
if (-not $s) { $s = [IO.File]::ReadAllText($PSCommandPath) }

$code = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class P1Bridge
{
    [StructLayout(LayoutKind.Sequential)]
    struct SP_DEVICE_INTERFACE_DATA { public int cbSize; public Guid InterfaceClassGuid; public int Flags; public IntPtr Reserved; }

    [DllImport("setupapi.dll", SetLastError = true)]
    static extern IntPtr SetupDiGetClassDevsW(ref Guid g, IntPtr enumerator, IntPtr hwnd, int flags);
    [DllImport("setupapi.dll", SetLastError = true)]
    static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr devInfo, ref Guid g, int index, ref SP_DEVICE_INTERFACE_DATA data);
    [DllImport("setupapi.dll", SetLastError = true)]
    static extern bool SetupDiGetDeviceInterfaceDetailW(IntPtr set, ref SP_DEVICE_INTERFACE_DATA data, IntPtr detail, int size, out int required, IntPtr devInfo);
    [DllImport("setupapi.dll")]
    static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFileW(string path, uint access, uint share, IntPtr sa, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ReadFile(IntPtr h, IntPtr buf, int n, IntPtr read, IntPtr ov);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool WriteFile(IntPtr h, IntPtr buf, int n, IntPtr written, IntPtr ov);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetOverlappedResult(IntPtr h, IntPtr ov, out int n, bool wait);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CancelIoEx(IntPtr h, IntPtr ov);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateEventW(IntPtr sa, bool manual, bool initial, IntPtr name);
    [DllImport("kernel32.dll")]
    static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr h);

    static readonly IntPtr INVALID = new IntPtr(-1);
    static Guid UsbDeviceGuid = new Guid("a5dcbf10-6530-11d2-901f-00c04fb951ed");
    static readonly string[] Ids = { "vid_4348&pid_5584" };
    static readonly object DevLock = new object();
    static IntPtr handle = IntPtr.Zero;
    static string openPath = null;
    public static string LastError = "";

    public static List<string> FindPaths()
    {
        List<string> found = new List<string>();
        IntPtr set = SetupDiGetClassDevsW(ref UsbDeviceGuid, IntPtr.Zero, IntPtr.Zero, 0x12);
        if (set == INVALID) return found;
        try
        {
            for (int i = 0; ; i++)
            {
                SP_DEVICE_INTERFACE_DATA d = new SP_DEVICE_INTERFACE_DATA();
                d.cbSize = Marshal.SizeOf(typeof(SP_DEVICE_INTERFACE_DATA));
                if (!SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref UsbDeviceGuid, i, ref d)) break;
                int need;
                SetupDiGetDeviceInterfaceDetailW(set, ref d, IntPtr.Zero, 0, out need, IntPtr.Zero);
                if (need <= 0) continue;
                IntPtr detail = Marshal.AllocHGlobal(need);
                try
                {
                    Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6);
                    if (!SetupDiGetDeviceInterfaceDetailW(set, ref d, detail, need, out need, IntPtr.Zero)) continue;
                    string path = Marshal.PtrToStringUni(new IntPtr(detail.ToInt64() + 4));
                    string low = path.ToLowerInvariant();
                    foreach (string id in Ids) if (low.Contains(id)) { found.Add(path); break; }
                }
                finally { Marshal.FreeHGlobal(detail); }
            }
        }
        finally { SetupDiDestroyDeviceInfoList(set); }
        return found;
    }

    static void CloseDev()
    {
        if (handle != IntPtr.Zero) { CancelIoEx(handle, IntPtr.Zero); CloseHandle(handle); }
        handle = IntPtr.Zero; openPath = null;
    }

    static void EnsureOpen()
    {
        if (handle != IntPtr.Zero) return;
        List<string> paths = FindPaths();
        if (paths.Count == 0) throw new IOException("P1 not found: turn the printer on and plug in the USB cable");
        IntPtr h = CreateFileW(paths[0], 0xC0000000, 0, IntPtr.Zero, 3, 0x40000000, IntPtr.Zero);
        if (h == INVALID || h == IntPtr.Zero)
            throw new IOException("Cannot open P1 (Windows error " + Marshal.GetLastWin32Error() + "). Close the Paperang app or other printer tools and try again.");
        handle = h; openPath = paths[0];
    }

    // One overlapped read or write. Returns bytes moved, or -1 on timeout.
    static int Io(bool write, byte[] data, int offset, int count, byte[] outBuf, int timeoutMs)
    {
        int ovSize = IntPtr.Size * 3 + 8;
        IntPtr ov = Marshal.AllocHGlobal(ovSize);
        for (int i = 0; i < ovSize; i++) Marshal.WriteByte(ov, i, 0);
        IntPtr ev = CreateEventW(IntPtr.Zero, true, false, IntPtr.Zero);
        Marshal.WriteIntPtr(ov, IntPtr.Size * 2 + 8, ev);
        int len = write ? count : outBuf.Length;
        IntPtr buf = Marshal.AllocHGlobal(Math.Max(1, len));
        try
        {
            if (write) Marshal.Copy(data, offset, buf, count);
            bool ok = write ? WriteFile(handle, buf, len, IntPtr.Zero, ov) : ReadFile(handle, buf, len, IntPtr.Zero, ov);
            int err = Marshal.GetLastWin32Error();
            if (!ok && err != 997) throw new IOException((write ? "Write" : "Read") + " failed, Windows error " + err);
            int n;
            uint w = WaitForSingleObject(ev, (uint)Math.Max(1, timeoutMs));
            if (w != 0)
            {
                CancelIoEx(handle, ov);
                bool done = GetOverlappedResult(handle, ov, out n, true);
                if (done && n > 0) { if (!write) Marshal.Copy(buf, outBuf, 0, n); return n; }
                return -1;
            }
            if (!GetOverlappedResult(handle, ov, out n, false))
                throw new IOException((write ? "Write" : "Read") + " failed, Windows error " + Marshal.GetLastWin32Error());
            if (!write && n > 0) Marshal.Copy(buf, outBuf, 0, n);
            return n;
        }
        finally { CloseHandle(ev); Marshal.FreeHGlobal(buf); Marshal.FreeHGlobal(ov); }
    }

    static bool HasFrame(List<byte> b)
    {
        for (int i = 0; i + 4 <= b.Count; i++)
        {
            if (b[i] != 0xA5 || b[i + 1] > 1) continue;
            int l = b[i + 2] | (b[i + 3] << 8);
            if (b.Count >= i + l + 9) return true;
        }
        return false;
    }

    // Write the request, then collect the reply until one whole A5 frame arrives or the time runs out.
    public static byte[] Transfer(byte[] data, int waitMs)
    {
        lock (DevLock)
        {
            try
            {
                EnsureOpen();
                int off = 0;
                while (off < data.Length)
                {
                    int n = Io(true, data, off, data.Length - off, null, 5000);
                    if (n <= 0) throw new IOException("Write timed out");
                    off += n;
                }
                List<byte> got = new List<byte>();
                byte[] rb = new byte[4096];
                DateTime end = DateTime.UtcNow.AddMilliseconds(waitMs);
                while (DateTime.UtcNow < end)
                {
                    int left = (int)(end - DateTime.UtcNow).TotalMilliseconds;
                    int n = Io(false, null, 0, 0, rb, Math.Max(1, Math.Min(200, left)));
                    if (n > 0) { for (int i = 0; i < n; i++) got.Add(rb[i]); if (HasFrame(got)) break; }
                    else if (n == 0) Thread.Sleep(5);
                }
                LastError = "";
                return got.ToArray();
            }
            catch (Exception e) { LastError = e.Message; CloseDev(); throw; }
        }
    }

    static string Allowed(string origin)
    {
        if (origin == null) return null;
        if (origin == "https://banphamaichonabot.github.io") return origin;
        if (origin.StartsWith("http://localhost") || origin.StartsWith("http://127.0.0.1")) return origin;
        return null;
    }

    static void Send(NetworkStream ns, int code, string type, byte[] body, string origin)
    {
        StringBuilder h = new StringBuilder();
        h.Append("HTTP/1.1 " + code + (code == 200 ? " OK" : code == 204 ? " No Content" : " Error") + "\r\n");
        if (origin != null) h.Append("Access-Control-Allow-Origin: " + origin + "\r\nVary: Origin\r\n");
        h.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: content-type\r\n");
        h.Append("Access-Control-Allow-Private-Network: true\r\nCache-Control: no-store\r\n");
        h.Append("Content-Type: " + type + "\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n\r\n");
        byte[] hb = Encoding.ASCII.GetBytes(h.ToString());
        ns.Write(hb, 0, hb.Length);
        if (body.Length > 0) ns.Write(body, 0, body.Length);
    }

    static string Json(string s) { return "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }

    static void Handle(TcpClient c)
    {
        using (c)
        {
            c.ReceiveTimeout = 10000; c.SendTimeout = 40000;
            NetworkStream ns = c.GetStream();
            List<byte> head = new List<byte>();
            int b;
            while ((b = ns.ReadByte()) >= 0)
            {
                head.Add((byte)b);
                int k = head.Count;
                if (k >= 4 && head[k - 4] == 13 && head[k - 3] == 10 && head[k - 2] == 13 && head[k - 1] == 10) break;
                if (k > 16384) return;
            }
            string[] lines = Encoding.ASCII.GetString(head.ToArray()).Split(new string[] { "\r\n" }, StringSplitOptions.None);
            string[] rl = lines[0].Split(' ');
            if (rl.Length < 2) return;
            string method = rl[0], target = rl[1], origin = null;
            int clen = 0;
            foreach (string l in lines)
            {
                int p = l.IndexOf(':'); if (p < 0) continue;
                string k = l.Substring(0, p).Trim().ToLowerInvariant(), v = l.Substring(p + 1).Trim();
                if (k == "content-length") int.TryParse(v, out clen);
                if (k == "origin") origin = v;
            }
            string allow = Allowed(origin);
            if (origin != null && allow == null) { Send(ns, 403, "text/plain", Encoding.UTF8.GetBytes("origin not allowed"), null); return; }
            byte[] body = new byte[Math.Max(0, Math.Min(clen, 1 << 20))];
            int got = 0;
            while (got < body.Length) { int n = ns.Read(body, got, body.Length - got); if (n <= 0) break; got += n; }
            if (method == "OPTIONS") { Send(ns, 204, "text/plain", new byte[0], allow); return; }
            string path = target, query = "";
            int q = target.IndexOf('?'); if (q >= 0) { path = target.Substring(0, q); query = target.Substring(q + 1); }
            try
            {
                if (path == "/status")
                {
                    List<string> p = FindPaths();
                    string j = "{\"ok\":true,\"app\":\"p1bridge\",\"ver\":1,\"device\":" + (p.Count > 0 ? "true" : "false") + ",\"open\":" + (handle != IntPtr.Zero ? "true" : "false") + ",\"error\":" + Json(LastError) + "}";
                    Send(ns, 200, "application/json", Encoding.UTF8.GetBytes(j), allow); return;
                }
                if (path == "/x" && method == "POST")
                {
                    int wait = 3000;
                    foreach (string kv in query.Split('&')) if (kv.StartsWith("t=")) int.TryParse(kv.Substring(2), out wait);
                    wait = Math.Max(0, Math.Min(wait, 60000));
                    byte[] reply = Transfer(body, wait);
                    Send(ns, 200, "application/octet-stream", reply, allow); return;
                }
                if (path == "/close") { lock (DevLock) CloseDev(); Send(ns, 200, "application/json", Encoding.UTF8.GetBytes("{\"ok\":true}"), allow); return; }
                Send(ns, 404, "text/plain", Encoding.UTF8.GetBytes("not found"), allow);
            }
            catch (Exception e) { Send(ns, 503, "text/plain", Encoding.UTF8.GetBytes(e.Message), allow); }
        }
    }

    public static void Serve(int port)
    {
        TcpListener l = new TcpListener(IPAddress.Loopback, port);
        l.Start();
        while (true)
        {
            TcpClient c = l.AcceptTcpClient();
            ThreadPool.QueueUserWorkItem(delegate (object o) { try { Handle((TcpClient)o); } catch { } }, c);
        }
    }
}
'@

# Already running? Then just report and leave.
try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/status"
    if ($r.Content -match 'p1bridge') { Write-Host "P1 Bridge is already running. You can close this window."; return }
} catch {}

Add-Type -TypeDefinition $code -Language CSharp

# Install for this user so it starts with Windows (no admin needed).
try {
    $dir = Join-Path $env:LOCALAPPDATA 'P1Bridge'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $ps1 = Join-Path $dir 'P1Bridge.ps1'
    [IO.File]::WriteAllText($ps1, $s)
    $cmd = 'powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $ps1 + '"'
    Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'P1Bridge' -Value $cmd
    $installed = $true
} catch { $installed = $false }

# Started from the downloaded file: hand over to a hidden copy and close this window.
if ($installed -and -not $PSCommandPath) {
    Start-Process -WindowStyle Hidden -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',$ps1)
    $ok = $false
    for ($i = 0; $i -lt 40 -and -not $ok; $i++) {
        Start-Sleep -Milliseconds 500
        try { $ok = ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/status").Content -match 'p1bridge') } catch {}
    }
    if ($ok) {
        Write-Host ""
        Write-Host "  Done. Paperang P1 Bridge is installed and running in the background."
        Write-Host "  It starts by itself every time Windows starts. No window needs to stay open."
        Write-Host "  Go back to the stock web page, turn on the P1 and plug in the USB cable."
        Write-Host ""
        Start-Sleep -Seconds 6
        return
    }
    Write-Host "  Background start did not answer, running in this window instead."
}

$found = [P1Bridge]::FindPaths()
Write-Host ""
Write-Host "  Paperang P1 Bridge is running on http://127.0.0.1:$Port"
if ($found.Count -gt 0) { Write-Host "  Printer found: Paperang P1 (USB)" } else { Write-Host "  Printer not found yet - turn it on and plug in the USB cable" }
if ($installed) { Write-Host "  Installed: it will start by itself every time Windows starts." }
Write-Host "  Go back to the stock web page and press Connect."
Write-Host "  You can minimise this window. Closing it stops printing until next restart."
Write-Host ""
[P1Bridge]::Serve($Port)
