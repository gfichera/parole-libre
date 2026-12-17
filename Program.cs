namespace ParoleLibre;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        DesktopOptions.PreparedUpdate? update;
        using (var instance = new Mutex(true, @"Local\ParoleLibreCamemBERTApp-v1", out bool firstInstance))
        {
            if (!firstInstance)
            {
                MessageBox.Show("Parole libre est déjà ouvert. Retrouve sa fenêtre dans la barre des tâches.",
                    "Parole libre", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            string dataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ParoleLibreCamemBERT", "Profil");
            using var window = new MainWindow(dataFolder);
            Application.Run(window);
            update = window.PendingUpdate;
        }
        if (update is not null) DesktopOptions.Install(update);
    }
}
