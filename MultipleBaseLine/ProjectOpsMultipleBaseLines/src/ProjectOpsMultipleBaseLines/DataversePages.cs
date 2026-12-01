using System;
using System.Collections.Generic;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    internal static class DataversePages
    {
        public const int PageSize = 5000;
        public const int BatchSize = 100;

        public static List<Entity> RetrieveAll(IOrganizationService service, QueryExpression query)
        {
            if (query.TopCount.HasValue)
            {
                query.PageInfo = null;
                return new List<Entity>(service.RetrieveMultiple(query).Entities);
            }

            var all = new List<Entity>();
            query.PageInfo = new PagingInfo { Count = PageSize, PageNumber = 1 };
            while (true)
            {
                var page = service.RetrieveMultiple(query);
                all.AddRange(page.Entities);
                if (!page.MoreRecords)
                    return all;
                query.PageInfo.PageNumber++;
                query.PageInfo.PagingCookie = page.PagingCookie;
            }
        }

        public static void Execute(IOrganizationService service, IList<OrganizationRequest> requests)
        {
            for (var offset = 0; offset < requests.Count; offset += BatchSize)
            {
                var bundle = new OrganizationRequestCollection();
                var end = Math.Min(offset + BatchSize, requests.Count);
                for (var index = offset; index < end; index++)
                    bundle.Add(requests[index]);

                var response = (ExecuteMultipleResponse)service.Execute(new ExecuteMultipleRequest
                {
                    Settings = new ExecuteMultipleSettings
                    {
                        ContinueOnError = false,
                        ReturnResponses = true
                    },
                    Requests = bundle
                });

                foreach (var item in response.Responses)
                {
                    if (item.Fault != null)
                        throw new InvalidOperationException(item.Fault.Message);
                }
            }
        }
    }

    internal static class Values
    {
        public static string Text(Entity entity, string attribute)
        {
            return entity.Contains(attribute) && entity[attribute] is string text ? text : string.Empty;
        }

        public static Guid? Lookup(Entity entity, string attribute)
        {
            return entity.Contains(attribute) && entity[attribute] is EntityReference reference ? reference.Id : (Guid?)null;
        }

        public static int? Option(Entity entity, string attribute)
        {
            return entity.Contains(attribute) && entity[attribute] is OptionSetValue option ? option.Value : (int?)null;
        }

        public static decimal? Decimal(Entity entity, string attribute)
        {
            if (!entity.Contains(attribute) || entity[attribute] == null)
                return null;
            if (entity[attribute] is Money money)
                return money.Value;
            if (entity[attribute] is decimal number)
                return number;
            return null;
        }

        public static double? Double(Entity entity, string attribute)
        {
            return entity.Contains(attribute) && entity[attribute] is double number ? number : (double?)null;
        }

        public static int? Integer(Entity entity, string attribute)
        {
            return entity.Contains(attribute) && entity[attribute] is int number ? number : (int?)null;
        }

        public static bool? Boolean(Entity entity, string attribute)
        {
            return entity.Contains(attribute) && entity[attribute] is bool value ? value : (bool?)null;
        }

        public static DateTime? Date(Entity entity, string attribute)
        {
            return entity.Contains(attribute) && entity[attribute] is DateTime value ? value : (DateTime?)null;
        }

        public static void Set(Entity entity, string attribute, string value)
        {
            if (!string.IsNullOrWhiteSpace(value))
                entity[attribute] = value;
        }

        public static void Set(Entity entity, string attribute, DateTime? value)
        {
            if (value.HasValue)
                entity[attribute] = value.Value;
        }

        public static void Set(Entity entity, string attribute, int? value)
        {
            if (value.HasValue)
                entity[attribute] = value.Value;
        }

        public static void Set(Entity entity, string attribute, decimal? value)
        {
            if (value.HasValue)
                entity[attribute] = value.Value;
        }

        public static void Set(Entity entity, string attribute, double? value)
        {
            if (value.HasValue)
                entity[attribute] = value.Value;
        }

        public static void Set(Entity entity, string attribute, bool? value)
        {
            if (value.HasValue)
                entity[attribute] = value.Value;
        }

        public static void Money(Entity entity, string attribute, decimal? value)
        {
            if (value.HasValue)
                entity[attribute] = new Money(value.Value);
        }

        public static void Lookup(Entity entity, string attribute, string logicalName, Guid? id)
        {
            if (id.HasValue && id.Value != Guid.Empty)
                entity[attribute] = new EntityReference(logicalName, id.Value);
        }

        public static void Option(Entity entity, string attribute, int? value)
        {
            if (value.HasValue)
                entity[attribute] = new OptionSetValue(value.Value);
        }
    }
}
