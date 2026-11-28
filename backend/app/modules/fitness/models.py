"""Fitness: gym, body and nutrition (IA M3). Weights are kilograms."""

import uuid
from datetime import date, datetime
from typing import ClassVar

from sqlalchemy import CheckConstraint, Float, Index, String, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB as PG_JSONB
from sqlmodel import Field

from app.shared.owned import JSONB, OwnedRow, enum_check, tstz

EQUIPMENT = ("barbell", "dumbbell", "machine", "cable", "bodyweight")
LOAD_TYPES = ("weight", "bodyweight", "reps", "time")
MUSCLES = (
    "chest",
    "back",
    "shoulders",
    "biceps",
    "triceps",
    "quads",
    "hamstrings",
    "glutes",
    "core",
    "cardio",
    "calves",
    "forearms",
    "upper_chest",
    "front_delts",
    "side_delts",
    "rear_delts",
    "lats",
    "traps",
    "rhomboids",
    "lower_back",
    "obliques",
    "abductors",
    "adductors",
    "tibialis",
    "hip_flexors",
    "neck",
)
# What a timed exercise records beside its time: walking or running speed,
# or added weight (a weighted plank). None: time alone.
TIME_TRACKS = ("speed", "weight")
SET_KINDS = ("warmup", "working", "drop", "failure")
WORKOUT_STATUSES = ("in_progress", "finished", "discarded")
MEAL_LABELS = ("breakfast", "lunch", "dinner", "snack")
MEAL_SOURCES = ("photo", "voice", "text", "manual", "connector")
MEAL_STATUSES = ("pending_estimate", "estimated", "confirmed")


class Exercise(OwnedRow, table=True):
    __tablename__ = "exercise"
    global_catalog: ClassVar[bool] = True  # built-in + own (catalog.py)
    __table_args__ = (
        enum_check("equipment", EQUIPMENT, name="ck_exercise_equipment"),
        enum_check("muscle", MUSCLES, name="ck_exercise_muscle"),
        enum_check("load_type", LOAD_TYPES, name="ck_exercise_load"),
        CheckConstraint("rep_min >= 1 AND rep_max >= rep_min", name="ck_exercise_reps"),
        CheckConstraint("increment >= 0", name="ck_exercise_increment"),
        CheckConstraint(
            "track IS NULL OR track IN ('speed', 'weight')", name="ck_exercise_track"
        ),
        CheckConstraint(
            "merged_into_id IS NULL OR merged_into_id <> id",
            name="ck_exercise_not_self_merged",
        ),
    )

    name: str = Field(max_length=80)
    equipment: str = Field(sa_type=String(12))  # type: ignore
    muscle: str = Field(sa_type=String(12))  # type: ignore
    load_type: str = Field(default="weight", sa_type=String(12))  # type: ignore
    rep_min: int = 8
    rep_max: int = 12
    increment: float = Field(default=2.5, sa_type=Float)
    archived: bool = False
    track: str | None = Field(default=None, sa_type=String(8))  # type: ignore
    # Former names that resolve to this exercise (merged rows' names).
    aliases: list[str] = Field(
        default_factory=list,
        sa_type=JSONB,
        sa_column_kwargs={"server_default": text("'[]'::jsonb")},
    )
    # Set: this row was merged into that one and is kept, archived, as a
    # pointer. Written only by ``merge_exercises``.
    merged_into_id: uuid.UUID | None = Field(
        default=None, foreign_key="exercise.id", ondelete="SET NULL", index=True
    )
    # Built in: every member of the tenant reads it; nobody edits it.
    is_global: bool = Field(
        default=False, sa_column_kwargs={"server_default": text("false")}
    )


class WorkoutTemplate(OwnedRow, table=True):
    __tablename__ = "workout_template"
    global_catalog: ClassVar[bool] = True  # built-in + own (catalog.py)

    name: str = Field(max_length=80)
    sort_order: int = 0
    # Built in: every member of the tenant reads it; nobody edits it.
    is_global: bool = Field(
        default=False, sa_column_kwargs={"server_default": text("false")}
    )
    # A copy someone shared: their name when it was accepted ("from Mia").
    # Written only by ``sharing``; sync never writes it.
    shared_from: str | None = Field(default=None, max_length=80)


class TemplateItem(OwnedRow, table=True):
    __tablename__ = "template_item"
    global_catalog: ClassVar[bool] = True  # built-in + own (catalog.py)
    __table_args__ = (
        UniqueConstraint("template_id", "position", name="uq_template_item_pos"),
        CheckConstraint("sets BETWEEN 1 AND 20", name="ck_template_item_sets"),
        CheckConstraint(
            "target_sec IS NULL OR target_sec BETWEEN 1 AND 86400",
            name="ck_template_item_target",
        ),
    )

    template_id: uuid.UUID = Field(
        foreign_key="workout_template.id", ondelete="CASCADE", index=True
    )
    exercise_id: uuid.UUID = Field(foreign_key="exercise.id", ondelete="CASCADE")
    position: int
    sets: int = 3
    # A timed exercise's goal, in seconds (e.g. 1200: walk 20 minutes).
    target_sec: int | None = None
    # Always its routine's: a built-in routine's slots are built in.
    is_global: bool = Field(
        default=False, sa_column_kwargs={"server_default": text("false")}
    )


class Workout(OwnedRow, table=True):
    """At most one ``in_progress`` workout per user (partial unique index in
    the migration)."""

    __tablename__ = "workout"
    __table_args__ = (
        Index(
            "uq_workout_one_active",
            "owner_id",
            unique=True,
            postgresql_where=text("status = 'in_progress' AND deleted_at IS NULL"),
        ),
        enum_check("status", WORKOUT_STATUSES, name="ck_workout_status"),
        enum_check("source", ("live", "chat"), name="ck_workout_source"),
        CheckConstraint(
            "kcal IS NULL OR (kcal >= 0 AND kcal <= 20000)", name="ck_workout_kcal"
        ),
        CheckConstraint(
            "steps IS NULL OR (steps >= 0 AND steps <= 300000)",
            name="ck_workout_steps",
        ),
    )

    name: str = Field(max_length=80)
    template_id: uuid.UUID | None = Field(
        default=None, foreign_key="workout_template.id", ondelete="SET NULL"
    )
    started_at: datetime = Field(sa_type=tstz(), index=True)  # type: ignore
    ended_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
    status: str = Field(default="in_progress", sa_type=String(12))  # type: ignore
    notes: str | None = Field(default=None, max_length=2000)
    source: str = Field(default="live", sa_type=String(5))  # type: ignore
    # Cardio logged with a chat workout: {activity, km?, min?}.
    cardio: dict[str, object] | None = Field(default=None, sa_type=JSONB)
    # Estimated active kcal (resting excluded) and steps taken, written by
    # the device after finishing; the server estimates kcal on finish when
    # it is still unset (``calc.estimate_workout_kcal``).
    kcal: float | None = Field(default=None, sa_type=Float)
    steps: int | None = None


class WorkoutExercise(OwnedRow, table=True):
    __tablename__ = "workout_exercise"
    __table_args__ = (
        UniqueConstraint("workout_id", "position", name="uq_workout_exercise_pos"),
    )

    workout_id: uuid.UUID = Field(
        foreign_key="workout.id", ondelete="CASCADE", index=True
    )
    exercise_id: uuid.UUID = Field(foreign_key="exercise.id", ondelete="RESTRICT")
    position: int
    note: str | None = Field(default=None, max_length=500)


class WorkoutSet(OwnedRow, table=True):
    __tablename__ = "workout_set"
    __table_args__ = (
        enum_check("kind", SET_KINDS, name="ck_workout_set_kind"),
        CheckConstraint("reps >= 0 AND reps <= 1000", name="ck_workout_set_reps"),
        CheckConstraint("weight >= 0 AND weight <= 2000", name="ck_workout_set_weight"),
        CheckConstraint(
            "duration_sec IS NULL OR duration_sec BETWEEN 0 AND 86400",
            name="ck_workout_set_duration",
        ),
        CheckConstraint(
            "speed_kmh IS NULL OR (speed_kmh >= 0 AND speed_kmh <= 60)",
            name="ck_workout_set_speed",
        ),
        CheckConstraint(
            "unit IS NULL OR unit IN ('kg', 'lb')", name="ck_workout_set_unit"
        ),
    )

    workout_exercise_id: uuid.UUID = Field(
        foreign_key="workout_exercise.id", ondelete="CASCADE", index=True
    )
    position: int
    reps: int = 0
    weight: float = Field(default=0, sa_type=Float)
    kind: str = Field(default="working", sa_type=String(8))  # type: ignore
    # A timed set: how long, and how fast (walking or running).
    duration_sec: int | None = None
    speed_kmh: float | None = Field(default=None, sa_type=Float)
    # The unit this set's weight was entered and is shown in; the weight
    # itself is always kilograms. None: the person's settings unit.
    unit: str | None = Field(default=None, sa_type=String(2))  # type: ignore
    completed_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore


class RestTimer(OwnedRow, table=True):
    __tablename__ = "rest_timer"
    __table_args__ = (UniqueConstraint("owner_id", name="uq_rest_timer_owner"),)

    ends_at: datetime = Field(sa_type=tstz())  # type: ignore
    duration_sec: int


class WeighIn(OwnedRow, table=True):
    __tablename__ = "weigh_in"
    __table_args__ = (
        CheckConstraint("weight_kg > 0 AND weight_kg < 500", name="ck_weigh_in_weight"),
        CheckConstraint(
            "body_fat_pct IS NULL OR (body_fat_pct > 0 AND body_fat_pct < 100)",
            name="ck_weigh_in_bf",
        ),
        CheckConstraint(
            "waist_cm IS NULL OR (waist_cm > 0 AND waist_cm < 300)",
            name="ck_weigh_in_waist",
        ),
    )

    measured_at: datetime = Field(sa_type=tstz(), index=True)  # type: ignore
    weight_kg: float = Field(sa_type=Float)
    body_fat_pct: float | None = Field(default=None, sa_type=Float)
    # Waist circumference in centimetres. Lean and fat mass are not stored:
    # they follow from weight and body fat.
    waist_cm: float | None = Field(default=None, sa_type=Float)
    note: str | None = Field(default=None, max_length=280)


RUN_KINDS = ("run", "walk")


class RunSession(OwnedRow, table=True):
    """A run or walk recorded on the phone. Only finished sessions reach the
    server (the one in progress lives on the device), so there is no status.

    ``route`` is a list of ``[lat, lng, alt_or_null, t_sec]`` points, t_sec
    being seconds since ``started_at``; ``splits`` is a list of
    ``{km, sec, elev_m}``."""

    __tablename__ = "run_session"
    __table_args__ = (
        enum_check("kind", RUN_KINDS, name="ck_run_session_kind"),
        CheckConstraint("ended_at >= started_at", name="ck_run_session_end"),
        CheckConstraint("moving_sec >= 0", name="ck_run_session_moving"),
        CheckConstraint(
            "distance_m >= 0 AND distance_m <= 1000000", name="ck_run_session_distance"
        ),
        CheckConstraint(
            "elevation_gain_m IS NULL OR elevation_gain_m >= 0",
            name="ck_run_session_elevation",
        ),
        CheckConstraint(
            "steps IS NULL OR (steps >= 0 AND steps <= 300000)",
            name="ck_run_session_steps",
        ),
        CheckConstraint(
            "(avg_hr IS NULL OR avg_hr BETWEEN 20 AND 250)"
            " AND (max_hr IS NULL OR max_hr BETWEEN 20 AND 250)",
            name="ck_run_session_hr",
        ),
        CheckConstraint(
            "kcal IS NULL OR (kcal >= 0 AND kcal <= 20000)", name="ck_run_session_kcal"
        ),
        CheckConstraint(
            "incline_pct IS NULL OR (incline_pct >= 0 AND incline_pct <= 40)",
            name="ck_run_session_incline",
        ),
    )

    kind: str = Field(sa_type=String(4))  # type: ignore
    name: str = Field(max_length=80)
    started_at: datetime = Field(sa_type=tstz(), index=True)  # type: ignore
    ended_at: datetime = Field(sa_type=tstz())  # type: ignore
    moving_sec: int = 0
    distance_m: float = Field(default=0, sa_type=Float)
    elevation_gain_m: float | None = Field(default=None, sa_type=Float)
    steps: int | None = None
    avg_hr: int | None = None
    max_hr: int | None = None
    kcal: float | None = Field(default=None, sa_type=Float)
    route: list[list[float | None]] = Field(
        default_factory=list,
        sa_type=JSONB,
        sa_column_kwargs={"server_default": text("'[]'::jsonb")},
    )
    splits: list[dict[str, object]] = Field(
        default_factory=list,
        sa_type=JSONB,
        sa_column_kwargs={"server_default": text("'[]'::jsonb")},
    )
    notes: str | None = Field(default=None, max_length=2000)
    # On a treadmill: no route, and distance_m is what the person entered
    # from the machine (or the phone's step-based estimate until they do).
    indoor: bool = Field(
        default=False, sa_column_kwargs={"server_default": text("false")}
    )
    incline_pct: float | None = Field(default=None, sa_type=Float)


class MacroTarget(OwnedRow, table=True):
    """Targets are versioned by ``effective_from`` so history keeps the
    target that applied on each day."""

    __tablename__ = "macro_target"
    __table_args__ = (
        UniqueConstraint("owner_id", "effective_from", name="uq_macro_target_day"),
        CheckConstraint(
            "kcal >= 0 AND protein >= 0 AND carbs >= 0 AND fat >= 0",
            name="ck_macro_target_nonneg",
        ),
        CheckConstraint(
            "(sat_fat_max_g IS NULL OR sat_fat_max_g >= 0)"
            " AND (sugar_max_g IS NULL OR sugar_max_g >= 0)"
            " AND (sodium_max_mg IS NULL OR sodium_max_mg >= 0)"
            " AND (fiber_g IS NULL OR fiber_g >= 0)",
            name="ck_macro_target_limits_nonneg",
        ),
        CheckConstraint(
            "(fiber_soluble_g IS NULL OR fiber_soluble_g >= 0)"
            " AND (fiber_insoluble_g IS NULL OR fiber_insoluble_g >= 0)",
            name="ck_macro_target_fiber_split_nonneg",
        ),
    )

    effective_from: date
    kcal: float = Field(sa_type=Float)
    protein: float = Field(sa_type=Float)
    carbs: float = Field(sa_type=Float)
    fat: float = Field(sa_type=Float)
    # Daily limits to stay under (saturated fat and sugar in grams, sodium in
    # mg) and the fiber goal in grams. NULL means the WHO default.
    sat_fat_max_g: float | None = Field(default=None, sa_type=Float)
    sugar_max_g: float | None = Field(default=None, sa_type=Float)
    sodium_max_mg: float | None = Field(default=None, sa_type=Float)
    fiber_g: float | None = Field(default=None, sa_type=Float)
    # Goals for each kind of fiber in grams; NULL means none is set.
    fiber_soluble_g: float | None = Field(default=None, sa_type=Float)
    fiber_insoluble_g: float | None = Field(default=None, sa_type=Float)


class TargetAdjustment(OwnedRow, table=True):
    """Burned kcal the user chose to add to one day's budget (eat-back from
    Apple Health). Applies to ``day`` only, unlike a versioned target."""

    __tablename__ = "target_adjustment"
    __table_args__ = (
        UniqueConstraint("owner_id", "day", name="uq_target_adjustment_day"),
        CheckConstraint("kcal >= 0", name="ck_target_adjustment_nonneg"),
    )

    day: date
    kcal: float = Field(sa_type=Float)
    source: str = Field(default="health", sa_type=String(8))  # type: ignore


class Meal(OwnedRow, table=True):
    __tablename__ = "meal"
    __table_args__ = (
        enum_check("label", MEAL_LABELS, name="ck_meal_label"),
        enum_check("source", MEAL_SOURCES, name="ck_meal_source"),
        enum_check("status", MEAL_STATUSES, name="ck_meal_status"),
        CheckConstraint(
            "confidence IS NULL OR (confidence >= 0 AND confidence <= 1)",
            name="ck_meal_confidence",
        ),
    )

    eaten_at: datetime = Field(sa_type=tstz(), index=True)  # type: ignore
    label: str = Field(sa_type=String(10))  # type: ignore
    source: str = Field(default="manual", sa_type=String(10))  # type: ignore
    photo_media_id: uuid.UUID | None = Field(
        default=None, foreign_key="media_object.id", ondelete="SET NULL"
    )
    raw_input: str = Field(default="", max_length=2000)
    status: str = Field(default="estimated", sa_type=String(16))  # type: ignore
    confidence: float | None = Field(default=None, sa_type=Float)
    # {question: str, options: [str]} while the estimate needs one answer.
    follow_up: dict[str, object] | None = Field(default=None, sa_type=JSONB)


class MealItem(OwnedRow, table=True):
    __tablename__ = "meal_item"
    __table_args__ = (
        CheckConstraint("qty > 0", name="ck_meal_item_qty"),
        CheckConstraint(
            "kcal >= 0 AND protein >= 0 AND carbs >= 0 AND fat >= 0",
            name="ck_meal_item_nonneg",
        ),
        CheckConstraint(
            "(fiber IS NULL OR fiber >= 0) AND (sat_fat IS NULL OR sat_fat >= 0)"
            " AND (sugar IS NULL OR sugar >= 0) AND (sodium IS NULL OR sodium >= 0)",
            name="ck_meal_item_detail_nonneg",
        ),
        CheckConstraint(
            "(fiber_soluble IS NULL OR fiber_soluble >= 0)"
            " AND (fiber_insoluble IS NULL OR fiber_insoluble >= 0)",
            name="ck_meal_item_fiber_split_nonneg",
        ),
    )

    meal_id: uuid.UUID = Field(foreign_key="meal.id", ondelete="CASCADE", index=True)
    position: int = 0
    name: str = Field(max_length=120)
    qty: float = Field(sa_type=Float)
    unit: str = Field(max_length=24)
    kcal: float = Field(sa_type=Float)
    protein: float = Field(sa_type=Float)
    carbs: float = Field(sa_type=Float)
    fat: float = Field(sa_type=Float)
    assumption: str | None = Field(default=None, max_length=280)
    # Optional detail: fiber, saturated fat and sugar in grams; sodium in mg.
    fiber: float | None = Field(default=None, sa_type=Float)
    sat_fat: float | None = Field(default=None, sa_type=Float)
    sugar: float | None = Field(default=None, sa_type=Float)
    sodium: float | None = Field(default=None, sa_type=Float)
    # Total fiber split by kind, in grams; NULL when the split is not known
    # (every item logged before it was tracked carries only its total).
    fiber_soluble: float | None = Field(default=None, sa_type=Float)
    fiber_insoluble: float | None = Field(default=None, sa_type=Float)


class FitnessSettings(OwnedRow, table=True):
    __tablename__ = "fitness_settings"
    __table_args__ = (
        UniqueConstraint("owner_id", name="uq_fitness_settings_owner"),
        enum_check("units", ("kg", "lb"), name="ck_fitness_units"),
        enum_check("progression", ("double", "linear"), name="ck_fitness_prog"),
        enum_check("ai_source", ("builtin", "connector"), name="ck_fitness_ai"),
        enum_check(
            "goal_direction", ("cut", "maintain", "bulk"), name="ck_fitness_goal"
        ),
        CheckConstraint("rest_sec BETWEEN 0 AND 900", name="ck_fitness_rest"),
        CheckConstraint("weekly_target BETWEEN 0 AND 14", name="ck_fitness_weekly"),
        enum_check("sex", ("male", "female"), name="ck_fitness_sex"),
        enum_check(
            "activity_level",
            ("sedentary", "light", "moderate", "active", "very_active"),
            name="ck_fitness_activity",
        ),
        enum_check(
            "plan_goal",
            ("lose", "maintain", "recomp", "build"),
            name="ck_fitness_plan_goal",
        ),
        CheckConstraint(
            "height_cm IS NULL OR height_cm BETWEEN 100 AND 250",
            name="ck_fitness_height",
        ),
        CheckConstraint(
            "birth_year IS NULL OR birth_year >= 1900", name="ck_fitness_birth_year"
        ),
    )

    units: str = Field(default="kg", sa_type=String(2))  # type: ignore
    rest_sec: int = 120
    weekly_target: int = 4
    # Daily weigh-in reminder time (HH:MM, user clock); None = off.
    weigh_in_reminder: str | None = Field(default="06:30", max_length=5)
    progression: str = Field(default="double", sa_type=String(8))  # type: ignore
    ai_source: str = Field(default="builtin", sa_type=String(10))  # type: ignore
    goal_direction: str = Field(default="maintain", sa_type=String(8))  # type: ignore
    goal_weight: float | None = Field(default=None, sa_type=Float)
    setup_done: bool = False
    # Profile for the formula-based daily plan; all optional.
    sex: str | None = Field(default=None, sa_type=String(6))  # type: ignore
    birth_year: int | None = None
    height_cm: float | None = Field(default=None, sa_type=Float)
    activity_level: str | None = Field(default=None, sa_type=String(11))  # type: ignore
    plan_goal: str | None = Field(default=None, sa_type=String(8))  # type: ignore


FOOD_BASES = ("100g", "piece", "serving")
FOOD_STATES = ("raw", "cooked", "as_sold")
# ``off``: Open Food Facts (crowd-sourced, ODbL); ``usda``: USDA FoodData
# Central (lab-analysed, public domain).
FOOD_SOURCES = (
    "label",
    "brand",
    "philfct",
    "usda",
    "recipe",
    "said",
    "import",
    "off",
)


class FoodItem(OwnedRow, table=True):
    """The food library: one food's nutrition, as read from a label, said
    by a member, or imported. A built-in food (``is_global``: one a bulk
    import of a public database made) is read by every member and edited by
    nobody; every other food is its owner's alone. Meal logging scales these
    values to the
    amount eaten before it falls back to an estimate, so the same food gives
    the same numbers every time.

    Values are per ``basis``: per 100 g, per piece or per serving
    (``unit_grams`` is the piece or serving weight, when known). Sugar is
    added sugar; sodium is in milligrams; every other amount is in grams."""

    __tablename__ = "food_item"
    global_catalog: ClassVar[bool] = True  # built-in + own (catalog.py)
    __table_args__ = (
        # One live built-in food per name in the tenant, and one live food
        # per name in each member's own foods; an own food may share a name
        # with a built-in one (it then ranks first).
        Index(
            "uq_food_item_global_key_live",
            "tenant_id",
            "key",
            unique=True,
            postgresql_where=text("is_global AND deleted_at IS NULL"),
        ),
        Index(
            "uq_food_item_owner_key_live",
            "owner_id",
            "key",
            unique=True,
            postgresql_where=text("NOT is_global AND deleted_at IS NULL"),
        ),
        enum_check("basis", FOOD_BASES, name="ck_food_item_basis"),
        enum_check("source", FOOD_SOURCES, name="ck_food_item_source"),
        CheckConstraint(
            "state IS NULL OR state IN ('raw', 'cooked', 'as_sold')",
            name="ck_food_item_state",
        ),
        CheckConstraint(
            "kcal >= 0 AND protein >= 0 AND carbs >= 0 AND fat >= 0",
            name="ck_food_item_nonneg",
        ),
        CheckConstraint(
            "(fiber IS NULL OR fiber >= 0) AND (sat_fat IS NULL OR sat_fat >= 0)"
            " AND (sugar IS NULL OR sugar >= 0) AND (sodium IS NULL OR sodium >= 0)",
            name="ck_food_item_detail_nonneg",
        ),
        CheckConstraint(
            "(fiber_soluble IS NULL OR fiber_soluble >= 0)"
            " AND (fiber_insoluble IS NULL OR fiber_insoluble >= 0)",
            name="ck_food_item_fiber_split_nonneg",
        ),
        CheckConstraint(
            "unit_grams IS NULL OR unit_grams > 0", name="ck_food_item_unit_grams"
        ),
        Index(
            "ix_food_item_tenant_barcode",
            "tenant_id",
            "barcode",
            postgresql_where=text("barcode IS NOT NULL AND deleted_at IS NULL"),
        ),
        # Lookups read the foods sharing a word with what was said
        # (``food_library.SEARCH_DOC``, the same expression).
        Index(
            "ix_food_item_search",
            text("to_tsvector('simple'::regconfig, key || ' ' || aliases::text)"),
            postgresql_using="gin",
        ),
    )

    name: str = Field(max_length=160)
    # The name folded for matching (lower case, plain words); one per owner.
    key: str = Field(max_length=160)
    # Other names it is called by ("sinangag", "garlic rice"), folded too.
    aliases: list[str] = Field(default_factory=list, sa_type=JSONB)
    basis: str = Field(default="100g", sa_type=String(8))  # type: ignore
    unit_grams: float | None = Field(default=None, sa_type=Float)
    state: str | None = Field(default=None, sa_type=String(8))  # type: ignore
    kcal: float = Field(sa_type=Float)
    protein: float = Field(default=0, sa_type=Float)
    carbs: float = Field(default=0, sa_type=Float)
    fat: float = Field(default=0, sa_type=Float)
    fiber: float | None = Field(default=None, sa_type=Float)
    sat_fat: float | None = Field(default=None, sa_type=Float)
    sugar: float | None = Field(default=None, sa_type=Float)
    sodium: float | None = Field(default=None, sa_type=Float)
    # Total fiber split by kind, in grams; NULL when the split is not known
    # (every item logged before it was tracked carries only its total).
    fiber_soluble: float | None = Field(default=None, sa_type=Float)
    fiber_insoluble: float | None = Field(default=None, sa_type=Float)
    source: str = Field(default="said", sa_type=String(8))  # type: ignore
    source_url: str | None = Field(default=None, max_length=500)
    # Where an imported row came from (a Notion page URL), so a re-import
    # updates it instead of adding a second copy.
    external_ref: str | None = Field(default=None, max_length=200)
    # A packaged product's EAN/UPC barcode, digits only.
    barcode: str | None = Field(default=None, max_length=14)
    notes: str | None = Field(default=None, max_length=500)
    photo_media_id: uuid.UUID | None = Field(
        default=None, foreign_key="media_object.id", ondelete="SET NULL"
    )
    verified: bool = False
    # On a built-in food these count every member's uses together (a
    # counter, not an edit).
    use_count: int = 0
    last_used_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
    # Built in (a bulk import of a public database made it): every member
    # of the tenant reads it; nobody edits it.
    is_global: bool = Field(
        default=False, sa_column_kwargs={"server_default": text("false")}
    )


SHARE_KINDS = ("template", "routine")
SHARE_STATUSES = ("pending", "accepted", "declined")


class FitnessShare(OwnedRow, table=True):
    """A workout template or weekly routine handed to someone else, who
    gets a copy of their own on accept (``sharing``). ``owner_id`` shares.

    Two uses of one shape:
    - ``recipient_id`` set: sent straight to that person (a friend), who
      accepts or declines once (``status``).
    - ``recipient_id`` NULL: what the sharer's invite links point at
      (``invite.object_id``). One per template and one routine per sharer,
      kept ``pending``; a routine's ``week`` is refreshed each time the
      sharer makes a link, so its open links hand over the latest week.

    ``week``: the seven days Monday first, each a template id or None (rest),
    as the sharer's phone held it when shared (the week lives on the phone).
    """

    __tablename__ = "fitness_share"
    __table_args__ = (
        enum_check("kind", SHARE_KINDS, name="ck_fitness_share_kind"),
        enum_check("status", SHARE_STATUSES, name="ck_fitness_share_status"),
        CheckConstraint(
            "(kind = 'template') = (template_id IS NOT NULL)",
            name="ck_fitness_share_template",
        ),
        CheckConstraint(
            "(kind = 'routine') = (week IS NOT NULL)", name="ck_fitness_share_week"
        ),
        CheckConstraint(
            "recipient_id IS NULL OR recipient_id <> owner_id",
            name="ck_fitness_share_not_self",
        ),
        Index("ix_fitness_share_recipient", "recipient_id"),
    )

    kind: str = Field(sa_type=String(8))  # type: ignore
    template_id: uuid.UUID | None = Field(
        default=None, foreign_key="workout_template.id", ondelete="CASCADE"
    )
    # none_as_null: a template share's week is SQL NULL, not JSON null (the
    # CHECK above tells the two kinds apart by it).
    week: list[str | None] | None = Field(
        default=None,
        sa_type=PG_JSONB(none_as_null=True),  # type: ignore[call-overload]
    )
    recipient_id: uuid.UUID | None = Field(
        default=None, foreign_key="user.id", ondelete="CASCADE"
    )
    status: str = Field(default="pending", sa_type=String(9))  # type: ignore
    responded_at: datetime | None = Field(default=None, sa_type=tstz())  # type: ignore
