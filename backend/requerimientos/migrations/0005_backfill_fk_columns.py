from django.db import migrations


def _mejor_colaborador(Colaborador, nombre):
    """Busca por nombre (case-insensitive); desempata prefiriendo activos,
    luego por nombre, luego por id — determinístico ante duplicados."""
    candidatos = list(Colaborador.objects.filter(name__iexact=nombre.strip()))
    if not candidatos:
        return None, False
    candidatos.sort(key=lambda c: (not c.active, c.name, str(c.id)))
    return candidatos[0], len(candidatos) > 1


def _backfill_campo(apps, modelo_nombre, campo_texto, campo_fk, stdout):
    Modelo = apps.get_model("requerimientos", modelo_nombre)
    Colaborador = apps.get_model("catalogs", "Colaborador")

    matched = unmatched = ambiguous = 0
    for fila in Modelo.objects.all().iterator():
        texto = (getattr(fila, campo_texto) or "").strip()
        if not texto:
            continue
        colaborador, es_ambiguo = _mejor_colaborador(Colaborador, texto)
        if colaborador is None:
            unmatched += 1
            continue
        if es_ambiguo:
            ambiguous += 1
        setattr(fila, campo_fk, colaborador)
        fila.save(update_fields=[campo_fk])
        matched += 1

    stdout(
        f"  {modelo_nombre}.{campo_texto}: {matched} emparejados, {unmatched} sin match, "
        f"{ambiguous} con nombre duplicado en Colaborador (se tomó el primero activo)."
    )


def backfill(apps, schema_editor):
    print("Backfill de asignados (texto -> Colaborador):")
    _backfill_campo(apps, "Solicitud", "business_owner", "business_owner_fk", print)
    _backfill_campo(apps, "Solicitud", "request_leader", "request_leader_fk", print)
    _backfill_campo(apps, "Proyecto", "responsible_person", "responsible_person_fk", print)


def revertir(apps, schema_editor):
    # Deliberadamente no reconstruye el texto original: una vez migrado, el
    # texto original ya no se toca (queda intacto hasta la migración 0006, que
    # sí lo elimina). Revertir esta migración solo limpia las FK de vuelta a
    # null; recuperar el texto no es necesario porque 0006 aún no lo borró.
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("requerimientos", "0004_add_fk_columns"),
    ]

    operations = [
        migrations.RunPython(backfill, revertir, elidable=False),
    ]
