#if WITH_DEV_AUTOMATION_TESTS

#include "HAL/PlatformTime.h"
#include "Misc/AutomationTest.h"

namespace
{
	DEFINE_LATENT_AUTOMATION_COMMAND_ONE_PARAMETER(FAutomationSafetyTimeoutCommand, double, StartTime);

	bool FAutomationSafetyTimeoutCommand::Update()
	{
		return FPlatformTime::Seconds() - StartTime >= 0.25;
	}
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(
	FAutomationSafetyFocusedFixture,
	"UE.MCP.Automation.FocusedFixture",
	EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FAutomationSafetyFocusedFixture::RunTest(const FString& Parameters)
{
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(
	FAutomationSafetyTimeoutFixture,
	"UE.MCP.Automation.TimeoutFixture",
	EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FAutomationSafetyTimeoutFixture::RunTest(const FString& Parameters)
{
	ADD_LATENT_AUTOMATION_COMMAND(FAutomationSafetyTimeoutCommand(FPlatformTime::Seconds()));
	return true;
}

#endif
