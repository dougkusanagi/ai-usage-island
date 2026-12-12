// Desktop pixels for one notch only. Input: CSS bounds relative to the
// window's client area and output size. Output: top-down BGRX over stdout.
using System;
using System.IO;
using System.Runtime.InteropServices;

static class Backdrop {
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int left, top, right, bottom; }

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr mode);
    [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr hwnd, out uint affinity);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, int[] info, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool GdiFlush();
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int mode);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, int sw, int sh, uint op);

    static void Main(string[] args) {
        SetProcessDpiAwarenessContext(new IntPtr(-4)); // per-monitor v2
        IntPtr hwnd = new IntPtr(long.Parse(args[0]));
        IntPtr dc = CreateCompatibleDC(IntPtr.Zero), bitmap = IntPtr.Zero, bits = IntPtr.Zero;
        if (dc == IntPtr.Zero) return;
        SetStretchBltMode(dc, 4); // HALFTONE
        byte[] pixels = null;
        int width = 0, height = 0;
        var output = Console.OpenStandardOutput();
        string line;
        while ((line = Console.ReadLine()) != null) {
            int[] a = Array.ConvertAll(line.Split(' '), int.Parse);
            Rect rect;
            uint affinity;
            if (!GetWindowRect(hwnd, out rect) || !IsWindowVisible(hwnd) ||
                !GetWindowDisplayAffinity(hwnd, out affinity) || affinity != 0x11) return;
            int w = a[6], h = a[7];
            if (w < 1 || h < 1 || w > 460 || h > 640 || a[0] < 0 || a[1] < 0 ||
                a[2] <= 0 || a[3] <= 0 || a[0]+a[2] > a[4] || a[1]+a[3] > a[5]) return;
            if (width != w || height != h) {
                int[] info = { 40, w, -h, (32 << 16) | 1, 0, 0, 0, 0, 0, 0 };
                IntPtr next = CreateDIBSection(dc, info, 0, out bits, IntPtr.Zero, 0);
                if (next == IntPtr.Zero || SelectObject(dc, next) == IntPtr.Zero) return;
                if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
                bitmap = next;
                pixels = new byte[w*h*4];
                width = w;
                height = h;
            }
            double dx = (rect.right - rect.left) / (double)a[4];
            double dy = (rect.bottom - rect.top) / (double)a[5];
            int x = (int)Math.Round(a[0]*dx), y = (int)Math.Round(a[1]*dy);
            int sw = (int)Math.Round((a[0]+a[2])*dx)-x, sh = (int)Math.Round((a[1]+a[3])*dy)-y;
            IntPtr screen = GetDC(IntPtr.Zero);
            if (screen == IntPtr.Zero) return;

            bool ok = StretchBlt(dc, 0, 0, w, h, screen, rect.left+x, rect.top+y, sw, sh, 0x40CC0020);
            ReleaseDC(IntPtr.Zero, screen);
            if (!ok || !GdiFlush()) return;
            Marshal.Copy(bits, pixels, 0, pixels.Length);
            output.Write(pixels, 0, pixels.Length);
            output.Flush();
        }
        DeleteDC(dc);
        DeleteObject(bitmap);
    }
}
