from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("requerimientos", "0005_backfill_fk_columns"),
    ]

    operations = [
        migrations.RemoveField(model_name="solicitud", name="business_owner"),
        migrations.RemoveField(model_name="solicitud", name="request_leader"),
        migrations.RemoveField(model_name="proyecto", name="responsible_person"),
        migrations.RenameField(model_name="solicitud", old_name="business_owner_fk", new_name="business_owner"),
        migrations.RenameField(model_name="solicitud", old_name="request_leader_fk", new_name="request_leader"),
        migrations.RenameField(
            model_name="proyecto", old_name="responsible_person_fk", new_name="responsible_person"
        ),
    ]
