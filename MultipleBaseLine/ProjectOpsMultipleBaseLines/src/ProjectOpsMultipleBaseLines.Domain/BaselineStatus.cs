using System;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    public static class BaselineStatus
    {
        public const int Creating = 1;
        public const int Completed = 2;
        public const int Failed = 3;
        public const int Approved = 4;
        public const int Superseded = 5;

        public static bool IsImmutable(int status)
        {
            return status == Completed || status == Approved || status == Superseded;
        }

        public static bool CanGenerate(int status)
        {
            return status == Creating || status == Failed;
        }
    }

    public static class BaselineLock
    {
        public const string MaintenanceTag = "axz-baseline-maintenance";

        public static bool IsMaintenanceTag(object? value)
        {
            return value is string tag && string.Equals(tag, MaintenanceTag, StringComparison.Ordinal);
        }

        // Create has no row to read: the header is the lookup on the payload. Update and Delete use the stored header.
        public static Guid? HeaderId(bool header, bool create, Guid id, Guid? onTarget, Guid? stored)
        {
            if (header)
                return id == Guid.Empty ? (Guid?)null : id;
            if (create || id == Guid.Empty)
                return Normalize(onTarget);
            return Normalize(stored) ?? Normalize(onTarget);
        }

        private static Guid? Normalize(Guid? id)
        {
            return id.HasValue && id.Value != Guid.Empty ? id : null;
        }
    }

    public static class BaselineSource
    {
        public const int Manual = 1;
        public const int MppMigration = 2;
        public const int Import = 3;
        public const int Other = 4;
    }

    public enum GenerationKind
    {
        Completed = 0,
        Failed = 1,
        Immutable = 2
    }

    public sealed class GenerationResult
    {
        public GenerationResult(GenerationKind kind, string message)
        {
            Kind = kind;
            Message = message ?? string.Empty;
        }

        public GenerationKind Kind { get; private set; }

        public string Message { get; private set; }

        public static GenerationResult Ok()
        {
            return new GenerationResult(GenerationKind.Completed, string.Empty);
        }

        public static GenerationResult Fail(string message)
        {
            return new GenerationResult(GenerationKind.Failed, message ?? string.Empty);
        }

        public static GenerationResult Immutable()
        {
            return new GenerationResult(GenerationKind.Immutable, "La Project Baseline completada no se puede modificar.");
        }
    }
}
