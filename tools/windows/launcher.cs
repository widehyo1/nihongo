// Nihongo Windows standalone GUI 런처.
// .NET Framework 4.x 내장 csc.exe로 컴파일(/target:winexe /win32icon:tools\windows\nihongo.ico).
// 콘솔 창 없이 tools\windows\launch.ps1 을 실행한다.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Nihongo")]
[assembly: AssemblyDescription("일본어 긴 글 타자연습")]
[assembly: AssemblyProduct("Nihongo")]

static class Program
{
    [STAThread]
    static int Main()
    {
        try
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string launchScript = Path.Combine(baseDir, "tools", "windows", "launch.ps1");
            if (!File.Exists(launchScript))
            {
                MessageBox.Show(
                    "실행 스크립트를 찾지 못했습니다.\n압축을 모두 푼 폴더에서 Nihongo.exe 를 실행해 주세요.\n\n" + launchScript,
                    "Nihongo",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return 1;
            }

            string ps = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.System),
                "WindowsPowerShell",
                "v1.0",
                "powershell.exe"
            );
            if (!File.Exists(ps))
            {
                ps = "powershell.exe";
            }

            var psi = new ProcessStartInfo
            {
                FileName = ps,
                Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + launchScript + "\"",
                WorkingDirectory = baseDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
            };
            Process.Start(psi);
            return 0;
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "앱을 시작하지 못했습니다.\n\n" + ex.Message,
                "Nihongo",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return 1;
        }
    }
}
